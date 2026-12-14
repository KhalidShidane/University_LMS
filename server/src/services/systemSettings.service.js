import SystemSetting from '../models/SystemSetting.js'
import { cached } from './cache.service.js'

// Read on many requests; cached for a minute and cleared whenever settings are saved.
export async function loadSystemSettings() {
  const settings = await cached('system-settings', 60_000, async () => await SystemSetting.findOne({ key: 'global' }).lean() || new SystemSetting().toObject())
  // Callers may adjust the object they get, so each one receives its own copy.
  return structuredClone(settings)
}
