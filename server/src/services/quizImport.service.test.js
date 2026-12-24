import test from 'node:test'
import assert from 'node:assert/strict'
import JSZip from 'jszip'
import { importQuizQuestions, quizTemplate, quizTemplates } from './quizImport.service.js'
import { parseExcelRows } from './excelWorkbook.service.js'

const escape = (value) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
async function workbook(rows) {
  const zip = await JSZip.loadAsync(await quizTemplate('multiple_choice').file)
  const xml = rows.map((values, rowIndex) => `<row r="${rowIndex + 1}">${values.map((value, index) => `<c r="${String.fromCharCode(65 + index)}${rowIndex + 1}" t="inlineStr"><is><t>${escape(value)}</t></is></c>`).join('')}</row>`).join('')
  zip.file('xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${xml}</sheetData></worksheet>`)
  return zip.generateAsync({ type: 'nodebuffer' })
}

test('each template has its header row and an instructions sheet', async () => {
  for (const type of Object.keys(quizTemplates)) {
    const file = await quizTemplate(type).file
    const zip = await JSZip.loadAsync(file)
    assert.ok(zip.file('xl/worksheets/sheet2.xml'), `${type} instructions sheet`)
    assert.deepEqual(await parseExcelRows(file), [])
    assert.match(await zip.file('xl/worksheets/sheet1.xml').async('string'), /questionText/)
  }
})

test('multiple choice rows import with the right answer index', async () => {
  const headers = quizTemplates.multiple_choice.headers
  const row = (text, options, answer) => [text, ...options, ...Array(8 - options.length).fill(''), answer]
  const questions = await importQuizQuestions('multiple_choice', await workbook([headers, row('2 + 2?', ['3', '4', '5'], 'B'), row('Capital of Somalia?', ['Mogadishu', 'Hargeisa'], 'a')]))
  assert.deepEqual(questions.map((question) => question.correctAnswer), [1, 0])
  assert.deepEqual(questions[0].options, ['3', '4', '5'])
})

test('row problems are all reported with their row numbers', async () => {
  const headers = quizTemplates.multiple_choice.headers
  await assert.rejects(importQuizQuestions('multiple_choice', await workbook([headers, ['Q1', 'x', 'y', '', '', '', '', '', '', 'C'], ['', 'x', 'y', '', '', '', '', '', '', 'A'], ['Q3', 'x', '', 'z', '', '', '', '', '', 'A']])), (error) => {
    assert.equal(error.status, 400)
    assert.deepEqual(error.details.errors.map((item) => item.row), [2, 3, 4])
    return true
  })
})

test('true / false accepts common spellings and rejects others', async () => {
  const questions = await importQuizQuestions('true_false', await workbook([['questionText', 'correctAnswer'], ['Water is wet', 'TRUE'], ['Fire is cold', 'been']]))
  assert.deepEqual(questions.map((question) => question.correctAnswer), [true, false])
  await assert.rejects(importQuizQuestions('true_false', await workbook([['questionText', 'correctAnswer'], ['Maybe', 'perhaps']])), /row/)
})

test('a file made from another template is refused', async () => {
  await assert.rejects(importQuizQuestions('true_false', await workbook([['questionText'], ['Explain osmosis']])), /not the true or false template/)
})
