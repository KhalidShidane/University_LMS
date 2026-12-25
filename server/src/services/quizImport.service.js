import { createExcelTemplate, parseExcelRows } from './excelWorkbook.service.js'

const optionLetters = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']
export const maxImportRows = 2000

export const quizTemplates = {
  multiple_choice: {
    filename: 'quiz-multiple-choice-template.xlsx',
    sheet: 'Multiple choice',
    headers: ['questionText', ...optionLetters.map((letter) => `option${letter}`), 'correctOption', 'marks'],
    notes: [
      'Multiple choice questions: one question per row on the first sheet.',
      'questionText: the question (up to 2,000 characters).',
      'optionA to optionH: the answer options. Fill at least optionA and optionB, in order, without gaps. Leave unused options empty.',
      'correctOption: the letter of the correct option, for example B.',
      'marks: the marks for each question. Write it once, in the first question row; every row left empty gets the same marks. Fill another row only to give that question different marks. If every row is empty, each question gets 1 mark. You can change the marks in the quiz later.',
      'Do not change the header row.',
    ],
  },
  true_false: {
    filename: 'quiz-true-false-template.xlsx',
    sheet: 'True or false',
    headers: ['questionText', 'correctAnswer', 'marks'],
    notes: [
      'True / False questions: one question per row on the first sheet.',
      'questionText: the statement (up to 2,000 characters).',
      'correctAnswer: True or False.',
      'marks: the marks for each question. Write it once, in the first question row; every row left empty gets the same marks. Fill another row only to give that question different marks. If every row is empty, each question gets 1 mark. You can change the marks in the quiz later.',
      'Do not change the header row.',
    ],
  },
  short_answer: {
    filename: 'quiz-short-answer-template.xlsx',
    sheet: 'Short answer',
    headers: ['questionText', 'marks'],
    notes: [
      'Short answer questions: one question per row on the first sheet.',
      'questionText: the question (up to 2,000 characters). Students type their answer and you grade it after they submit.',
      'marks: the marks for each question. Write it once, in the first question row; every row left empty gets the same marks. Fill another row only to give that question different marks. If every row is empty, each question gets 1 mark. You can change the marks in the quiz later.',
      'Do not change the header row.',
    ],
  },
}

const badRequest = (message, details) => Object.assign(new Error(message), { status: 400, ...(details ? { details } : {}) })

export function quizTemplate(type) {
  const template = quizTemplates[type]
  if (!template) return null
  return { filename: template.filename, file: createExcelTemplate(template.headers, template.sheet, { notes: template.notes }) }
}

function parseTrueFalse(value) {
  const text = String(value || '').trim().toLowerCase()
  if (['true', 't', 'yes', '1', 'run'].includes(text)) return true
  if (['false', 'f', 'no', '0', 'been'].includes(text)) return false
  return null
}

/** Marks written in a row, or null when the cell is empty. Old templates have no marks column. */
function parseMarks(row) {
  const text = String(row.marks ?? '').trim().replace(',', '.')
  if (!text) return null
  const value = Number(text)
  if (!Number.isFinite(value) || value < 0.5 || value > 1000) throw new Error('marks must be a number from 0.5 to 1000')
  return Math.round(value * 100) / 100
}

function parseRow(type, row) {
  const marks = parseMarks(row)
  const questionText = String(row.questiontext || '').trim()
  if (!questionText) throw new Error('questionText is empty')
  if (questionText.length > 2000) throw new Error('questionText is longer than 2,000 characters')
  if (type === 'multiple_choice') {
    const cells = optionLetters.map((letter) => String(row[`option${letter.toLowerCase()}`] || '').trim())
    const lastFilled = cells.findLastIndex(Boolean)
    const options = cells.slice(0, lastFilled + 1)
    if (options.length < 2) throw new Error('Fill at least optionA and optionB')
    const gap = options.findIndex((option) => !option)
    if (gap !== -1) throw new Error(`option${optionLetters[gap]} is empty; fill options in order without gaps`)
    if (options.some((option) => option.length > 500)) throw new Error('Each option must be 500 characters or less')
    const answer = String(row.correctoption || '').trim().toUpperCase()
    let correctOption = optionLetters.indexOf(answer)
    if (correctOption === -1 && /^[1-8]$/.test(answer)) correctOption = Number(answer) - 1
    if (correctOption === -1) throw new Error('correctOption must be a letter from A to H')
    if (correctOption >= options.length) throw new Error(`correctOption ${optionLetters[correctOption]} has no option text`)
    return { questionType: type, questionText, options, correctAnswer: correctOption, marks }
  }
  if (type === 'true_false') {
    const answer = parseTrueFalse(row.correctanswer)
    if (answer === null) throw new Error('correctAnswer must be True or False')
    return { questionType: type, questionText, correctAnswer: answer, marks }
  }
  return { questionType: type, questionText, marks }
}

/**
 * Reads a filled quiz template. Throws with every row problem listed, or returns the questions and
 * the marks per question: the first marks written in the file, used for every row left empty (1 if none).
 */
export async function importQuizQuestions(type, buffer) {
  const template = quizTemplates[type]
  if (!template) throw badRequest('Choose multiple choice, true / false, or short answer')
  let rows
  try { rows = await parseExcelRows(buffer) } catch (error) { throw error.status ? error : badRequest('This file is not a readable Excel .xlsx workbook') }
  if (!rows.length) throw badRequest('The file has no question rows under the header')
  if (rows.length > maxImportRows) throw badRequest(`Upload up to ${maxImportRows} questions per file`)
  const required = type === 'multiple_choice' ? ['questiontext', 'optiona', 'optionb', 'correctoption'] : type === 'true_false' ? ['questiontext', 'correctanswer'] : ['questiontext']
  const missing = required.filter((header) => !Object.hasOwn(rows[0], header))
  if (missing.length) throw badRequest(`This is not the ${template.sheet.toLowerCase()} template: columns missing (${missing.join(', ')}). Download the template again.`)
  const questions = []
  const errors = []
  for (const [index, row] of rows.entries()) {
    try { questions.push(parseRow(type, row)) } catch (error) { errors.push({ row: index + 2, message: error.message }) }
  }
  if (errors.length) throw badRequest(`${errors.length} row${errors.length === 1 ? ' has' : 's have'} a problem. Fix ${errors.length === 1 ? 'it' : 'them'} and upload the file again.`, { errors: errors.slice(0, 50) })
  const written = questions.find((question) => question.marks !== null)?.marks ?? null
  const marks = written ?? 1
  return { questions: questions.map((question) => ({ ...question, marks: question.marks ?? marks })), marks: written }
}
