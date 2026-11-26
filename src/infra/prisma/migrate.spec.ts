import { EventEmitter } from 'node:events'
import { spawn } from 'node:child_process'

jest.mock('node:child_process', () => ({ spawn: jest.fn() }))

import { applyMigrations } from './migrate'

const mockedSpawn = spawn as unknown as jest.Mock

/** Фейковый child-процесс: EventEmitter с наблюдаемым exit-событием. */
function fakeChild(): { child: EventEmitter; emitExit: (code: number | null) => void } {
  const child = new EventEmitter()
  return { child, emitExit: (code) => child.emit('exit', code) }
}

describe('applyMigrations', () => {
  beforeEach(() => {
    mockedSpawn.mockReset()
  })

  it('запускает prisma migrate deploy через node', async () => {
    const { child, emitExit } = fakeChild()
    mockedSpawn.mockReturnValue(child)

    const promise = applyMigrations()
    emitExit(0)
    await expect(promise).resolves.toBeUndefined()

    expect(mockedSpawn).toHaveBeenCalledWith(
      'node',
      ['./node_modules/prisma/build/index.js', 'migrate', 'deploy'],
      expect.objectContaining({ stdio: 'inherit' }),
    )
  })

  it('reject, если CLI завершился с ненулевым кодом', async () => {
    const { child, emitExit } = fakeChild()
    mockedSpawn.mockReturnValue(child)

    const promise = applyMigrations()
    const assertion = expect(promise).rejects.toThrow('завершился с кодом 1')
    emitExit(1)
    await assertion
  })

  it('reject при ошибке запуска процесса (например, нет CLI в образе)', async () => {
    const { child } = fakeChild()
    mockedSpawn.mockReturnValue(child)

    const promise = applyMigrations()
    const assertion = expect(promise).rejects.toThrow('Не удалось запустить prisma migrate deploy')
    child.emit('error', new Error('spawn failed'))
    await assertion
  })
})
