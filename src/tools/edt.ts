import { OnecTool } from './onecTool'
import { unlink } from 'fs/promises'
import { join } from 'path'
import * as core from '@actions/core'
import { logger } from '../onegetjs/logger'
import { exec } from '@actions/exec'
import * as tc from '@actions/tool-cache'
import { downloadRelease } from '../onegetjs'
import { findFiles, findFirstFile } from '../fileLocator'

export class EDT extends OnecTool {
  INSTALLED_CACHE_PRIMARY_KEY = 'edt'
  version: string
  cache_: string[]
  platform: string
  downloadTimeout?: number
  constructor(version: string, platform: string, downloadTimeout?: number) {
    super()
    this.version = version
    this.platform = platform
    this.cache_ = this.getCacheDirs()
    this.downloadTimeout = downloadTimeout
  }
  async download(directory = this.getInstallersPath()): Promise<void> {
    const onegetPlatform = this.getPlatformType()

    await downloadRelease(
      {
        project: 'DevelopmentTools10',
        version: this.version,
        osName: onegetPlatform,
        offline: true
      },
      directory,
      true,
      this.downloadTimeout
    )
  }

  async install(directory = this.getInstallersPath()): Promise<void> {
    if (this.isWindows()) {
      await this.extractWindowsInstaller(directory)
    }

    const installerPattern = this.isWindows()
      ? '1ce-installer-cli.exe'
      : '1ce-installer-cli'
    const files = await findFiles(`${directory}/**/${installerPattern}`)

    logger.info(`finded ${files}`)

    const install_arg = [
      'install',
      '--ignore-hardware-checks',
      '--ignore-signature-warnings',
      '--overwrite'
    ]

    if (this.isLinux()) {
      await exec('sudo', [files[0], ...install_arg])
    } else if (this.isWindows()) {
      await exec(files[0], install_arg)
    } else {
      core.setFailed(`Unrecognized os${this.platform}`)
    }
  }

  private async extractWindowsInstaller(directory: string): Promise<void> {
    const archive = await findFirstFile(
      `${directory}/**/1c_edt_distr_offline*.zip`
    )
    if (!archive) return

    await tc.extractZip(archive, join(directory, 'edt'))
    try {
      await unlink(archive)
    } catch (error) {
      logger.warning(`Failed to remove extracted archive ${archive}: ${error}`)
    }
  }

  getCacheDirs(): string[] {
    if (this.isWindows()) {
      return ['C:/Program Files/1C', 'C:/ProgramData/1C/1CE/ring-commands.cfg']
    } else if (this.isLinux()) {
      //ring-commands.cfg — файл, пути кэша должны быть каталогами:
      //actions/cache распаковывает архив в указанные пути от имени раннера
      return ['/opt/1C', '/etc/1C/1CE']
    } else if (this.isMac()) {
      return ['/Applications/1C']
    } else {
      throw new Error('Not supported on this OS type')
    }
  }

  getRunFileNames(): string[] {
    if (this.isWindows()) {
      return ['ring.bat', '1cedtcli.bat']
    } else {
      return ['ring', '1cedtcli.sh']
    }
  }
}
