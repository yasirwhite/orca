import { readFile } from 'node:fs/promises'

const READ_BATCH_SIZE = 16

export async function readSourcesInOrder(
  paths: readonly string[],
  consume: (source: string) => void,
  readText: (path: string) => Promise<string> = (path) => readFile(path, 'utf8')
): Promise<void> {
  for (let offset = 0; offset < paths.length; offset += READ_BATCH_SIZE) {
    const sources = await Promise.all(paths.slice(offset, offset + READ_BATCH_SIZE).map(readText))
    for (const source of sources) {
      consume(source)
    }
  }
}
