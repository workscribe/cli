// Run as a child process by write-config-concurrent.test.ts: saves the configuration with one excluded folder, the way
// `workscribe exclude <folder>` does, after waiting for the shared start time so that every process writes together.
import { readConfig, writeConfig } from '../../../src/config'

const [folder, startAt] = process.argv.slice(2)
const config = readConfig()
while (Date.now() < Number(startAt)) {
  // Spin: a sleep would let the processes drift apart
}
writeConfig({ ...config, capture: { ...config.capture, excludePaths: [folder] } })
