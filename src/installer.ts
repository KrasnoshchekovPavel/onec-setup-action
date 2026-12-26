import * as core from '@actions/core'
import { isCacheFeatureAvailable } from './utils'
import * as tools from './tools'
import { CacheManager } from './tools/cacheManager'
import { PathManager } from './tools/pathManager'
import { logger } from './onegetjs/logger'
import { createTempDirectory, removeTempDirectory } from './temp'

export async function run(): Promise<void> {
  const type = core.getInput('type')
  const edt_version = core.getInput('edt_version')
  const onec_version = core.getInput('onec_version')
  const downloadTimeout = parseInt(
    core.getInput('download_timeout') || '1800',
    10
  )

  const useCache = core.getBooleanInput('cache') && isCacheFeatureAvailable()
  const useCacheDistr =
    core.getBooleanInput('cache_distr') && isCacheFeatureAvailable()
  let installer

  if (type === 'edt') {
    if (edt_version === undefined) {
      throw new Error('EDT version not specified')
    }
    installer = new tools.EDT(edt_version, process.platform, downloadTimeout)
  } else if (type === 'onec') {
    logger.info('Install 1C:Enterprise v.' + onec_version)
    if (onec_version === undefined) {
      throw new Error('Onec version not specified')
    }
    installer = new tools.Platform83(
      onec_version,
      process.platform,
      downloadTimeout
    )
  } else {
    throw new Error('failed to recognize the installer type')
  }

  const cacheManager = new CacheManager()
  const pathManager = new PathManager()

  let installationRestoredKey: string | undefined
  let installationRestored = false

  if (useCache) {
    installationRestoredKey = await cacheManager.restoreInstalled(
      installer.computeInstalledKey(),
      installer.cache_
    )
    installationRestored = installationRestoredKey !== undefined
  }

  if (installationRestored) {
    await pathManager.addExecutablesToPath(
      installer.cache_[0],
      installer.getRunFileNames()
    )
    return
  }

  await installFromDistribution(installer, cacheManager, useCacheDistr)
  logger.info('Installing success')
  await pathManager.addExecutablesToPath(
    installer.cache_[0],
    installer.getRunFileNames()
  )
  logger.info('Env variable `PATH` updated')

  if (useCache) {
    await cacheManager.saveInstalled(
      installer.computeInstalledKey(),
      installer.cache_
    )
  }
}

async function installFromDistribution(
  installer: tools.OnecTool,
  cacheManager: CacheManager,
  useCacheDistr: boolean
): Promise<void> {
  const cachePath = useCacheDistr ? installer.getInstallersPath() : undefined
  const directory = await createTempDirectory(cachePath)
  try {
    const cacheKey =
      directory === cachePath ? installer.computeInstallerKey() : undefined
    const restoredKey = cacheKey
      ? await cacheManager.restoreInstaller(cacheKey, [directory])
      : undefined

    if (restoredKey === undefined) {
      await installer.download(directory)
      logger.info('Installer downloaded')
      if (cacheKey) {
        await cacheManager.saveInstaller(cacheKey, [directory])
        logger.info('Installer cached')
      }
    }

    await installer.install(directory)
  } finally {
    await removeTempDirectory(directory)
  }
}
