import { mkdir, mkdtemp, rm } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { logger } from './onegetjs/logger'

export async function createTempDirectory(cachePath?: string): Promise<string> {
  // The cache version depends on the path. Only claim it if we created it.
  if (cachePath) {
    try {
      await mkdir(cachePath, { mode: 0o700 })
      return cachePath
    } catch (error) {
      if ((error as { code?: string }).code !== 'EEXIST') throw error
      logger.warning(
        `Directory ${cachePath} is in use. Skipping installer cache.`
      )
    }
  }

  return mkdtemp(join(process.env.RUNNER_TEMP || tmpdir(), 'onec-setup-'))
}

export async function removeTempDirectory(directory: string): Promise<void> {
  try {
    await rm(directory, { recursive: true, force: true, maxRetries: 3 })
  } catch (error) {
    logger.warning(
      `Failed to remove temporary directory ${directory}: ${error}`
    )
  }
}
