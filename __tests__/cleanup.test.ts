import * as core from '@actions/core'
import * as exec from '@actions/exec'
import * as tc from '@actions/tool-cache'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { run } from '../src/installer'
import OneGet, { downloadRelease } from '../src/onegetjs'
import { CacheManager, OnecTool, Platform83 } from '../src/tools'
import * as utils from '../src/utils'
import * as platform from '../src/platform'

jest.mock('../src/onegetjs/downloader')
jest.mock('../src/tools/cacheManager')
jest.mock('../src/tools/pathManager')
jest.mock('../src/onegetjs/logger')

const release = { project: 'Platform83', version: '8.3.27.2342' }
const cache = jest.mocked(CacheManager.prototype)
let root: string
let cachePath: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'onec-setup-test-'))
  cachePath = join(root, 'installer')
  jest.replaceProperty(process, 'env', { ...process.env, RUNNER_TEMP: root })
  jest.spyOn(OnecTool.prototype, 'getInstallersPath').mockReturnValue(cachePath)
  jest.spyOn(utils, 'isCacheFeatureAvailable').mockReturnValue(true)
  jest.spyOn(core, 'getBooleanInput').mockReturnValue(true)
  jest
    .spyOn(core, 'getInput')
    .mockImplementation(name => (name === 'type' ? 'onec' : release.version))
  jest.spyOn(OneGet.prototype, 'versionInfo').mockResolvedValue({
    name: release.version,
    url: '',
    files: []
  })
  jest.spyOn(OneGet.prototype, 'download').mockImplementation(async function (
    this: OneGet
  ) {
    const archivePath = join(this.downloadTo, 'setup.tar.gz')
    await writeFile(archivePath, 'archive')
    return [archivePath]
  })
  jest.spyOn(tc, 'extractTar').mockImplementation(async (file, directory) => {
    expect(await readFile(file, 'utf8')).toBe('archive')
    await writeFile(join(directory!, 'setup'), 'installer')
    return directory!
  })
  jest.spyOn(Platform83.prototype, 'install').mockResolvedValue()
})

afterEach(async () => {
  jest.restoreAllMocks()
  await rm(root, { recursive: true, force: true })
})

it('removes downloads before caching and installers before saving the product', async () => {
  cache.saveInstaller.mockImplementationOnce(async (_, [directory]) => {
    expect(await readdir(root)).toEqual(['installer'])
    expect(await readdir(directory)).toEqual(['setup'])
  })
  jest
    .mocked(Platform83.prototype.install)
    .mockImplementationOnce(async directory => {
      expect(await readFile(join(directory!, 'setup'), 'utf8')).toBe(
        'installer'
      )
      await writeFile(join(root, 'product'), 'installed')
    })
  cache.saveInstalled.mockImplementationOnce(async () => {
    expect(await readdir(root)).toEqual(['product'])
  })

  await run()

  expect(cache.saveInstaller).toHaveBeenCalledWith(
    ...cache.restoreInstaller.mock.calls[0]
  )
  expect(cache.saveInstalled).toHaveBeenCalledTimes(1)
  expect(await readdir(root)).toEqual(['product'])
})

it('removes restored installers even when installation fails', async () => {
  cache.restoreInstaller.mockImplementationOnce(async (key, [directory]) => {
    await writeFile(join(directory, 'setup'), 'cached')
    return key
  })
  jest
    .mocked(Platform83.prototype.install)
    .mockRejectedValueOnce(new Error('install failed'))

  await expect(run()).rejects.toThrow('install failed')

  expect(OneGet.prototype.download).not.toHaveBeenCalled()
  expect(cache.saveInstaller).not.toHaveBeenCalled()
  expect(await readdir(root)).toEqual([])
})

it('skips installer preparation on an installed product cache hit', async () => {
  cache.restoreInstalled.mockResolvedValueOnce('cached')
  await run()
  expect(cache.restoreInstaller).not.toHaveBeenCalled()
  expect(Platform83.prototype.install).not.toHaveBeenCalled()
  expect(await readdir(root)).toEqual([])
})

it('leaves an existing installer directory untouched', async () => {
  await mkdir(cachePath)
  await writeFile(join(cachePath, 'keep'), 'existing')

  await run()

  expect(cache.restoreInstaller).not.toHaveBeenCalled()
  expect(cache.saveInstaller).not.toHaveBeenCalled()
  expect(Platform83.prototype.install).toHaveBeenCalledTimes(1)
  expect(Platform83.prototype.install).not.toHaveBeenCalledWith(cachePath)
  expect(await readdir(root)).toEqual(['installer'])
  expect(await readdir(cachePath)).toEqual(['keep'])
})

it('cleans up an interrupted download without losing the original error', async () => {
  jest.mocked(OneGet.prototype.download).mockImplementationOnce(async function (
    this: OneGet
  ) {
    await writeFile(join(this.downloadTo, 'partial'), 'incomplete')
    throw new Error('download failed')
  })

  await expect(run()).rejects.toThrow('download failed')
  expect(cache.saveInstaller).not.toHaveBeenCalled()
  expect(await readdir(root)).toEqual([])
})

it('cleans up partially extracted files on failure without caching', async () => {
  jest.mocked(core.getBooleanInput).mockReturnValue(false)
  jest.mocked(tc.extractTar).mockImplementationOnce(async (_, directory) => {
    await writeFile(join(directory!, 'partial'), 'incomplete')
    throw new Error('unpack failed')
  })

  await expect(run()).rejects.toThrow('unpack failed')
  expect(await readdir(root)).toEqual([])
})

it('keeps the requested archive for downloads without extraction', async () => {
  await downloadRelease(release, join(root, 'output'))
  expect(await readFile(join(root, 'output', 'setup.tar.gz'), 'utf8')).toBe(
    'archive'
  )
})

it('extracts the nested EDT zip inside the temporary installer directory on Windows', async () => {
  jest
    .mocked(core.getInput)
    .mockImplementation(name => (name === 'type' ? 'edt' : '2026.2.2'))
  jest.spyOn(platform, 'isWindows').mockReturnValue(true)
  jest.spyOn(platform, 'isLinux').mockReturnValue(false)
  const nested = join(cachePath, '1c_edt_distr_offline.zip')
  jest.mocked(tc.extractTar).mockImplementationOnce(async () => {
    await writeFile(nested, 'zip')
    return cachePath
  })
  jest.spyOn(tc, 'extractZip').mockImplementation(async (_, directory) => {
    await mkdir(directory!)
    await writeFile(join(directory!, '1ce-installer-cli.exe'), 'installer')
    return directory!
  })
  jest.spyOn(exec, 'exec').mockImplementation(async () => {
    expect(await readdir(cachePath)).toEqual(['edt'])
    return 0
  })

  await run()

  expect(exec.exec).toHaveBeenCalledWith(
    join(cachePath, 'edt', '1ce-installer-cli.exe'),
    expect.any(Array)
  )
  expect(await readdir(root)).toEqual([])
})
