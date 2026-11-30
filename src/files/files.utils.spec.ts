import { buildObjectKey, contentDisposition, safeExtension, sanitizeFileName } from './files.utils'

describe('files.utils', () => {
  describe('safeExtension', () => {
    it('берёт расширение в нижнем регистре', () => {
      expect(safeExtension('Photo.PNG')).toBe('.png')
    })

    it('игнорирует имя без расширения и «путь» в имени', () => {
      expect(safeExtension('README')).toBe('')
      // `../` в ключ не попадает: расширением считается только последний сегмент
      expect(safeExtension('../../etc/passwd')).toBe('')
    })

    it('не пропускает слишком длинное или не-алфавитно-цифровое расширение', () => {
      expect(safeExtension('archive.tar.gz')).toBe('.gz')
      expect(safeExtension('report.verylongextension')).toBe('')
      expect(safeExtension('file.p df')).toBe('')
    })
  })

  describe('buildObjectKey', () => {
    it('строит ключ files/<userId>/<uuid><ext>', () => {
      const key = buildObjectKey(7, 'Отчёт 2026.pdf')

      expect(key).toMatch(/^files\/7\/[0-9a-f-]{36}\.pdf$/)
    })

    it('не включает имя клиента в ключ (защита от ../ и коллизий)', () => {
      const key = buildObjectKey(7, '../../secret.txt')

      expect(key).not.toContain('..')
      expect(key).not.toContain('secret')
    })

    it('ключи уникальны для одного и того же имени', () => {
      expect(buildObjectKey(7, 'a.txt')).not.toBe(buildObjectKey(7, 'a.txt'))
    })
  })

  describe('sanitizeFileName', () => {
    it('убирает управляющие символы, кавычки и обратные слэши', () => {
      expect(sanitizeFileName('evil"\r\nname\\.txt')).toBe('evilname.txt')
    })

    it('пустое имя заменяется на file', () => {
      expect(sanitizeFileName('   ')).toBe('file')
    })

    it('обрезает слишком длинное имя', () => {
      expect(sanitizeFileName('a'.repeat(300))).toHaveLength(255)
    })
  })

  describe('contentDisposition', () => {
    it('отдаёт ASCII-имя и UTF-8 (RFC 5987) для кириллицы', () => {
      const header = contentDisposition('отчёт.pdf')

      expect(header).toBe(`attachment; filename="${'_'.repeat(5)}.pdf"; filename*=UTF-8''${encodeURIComponent('отчёт.pdf')}`)
    })

    it('не ломает заголовок кавычками из имени', () => {
      expect(contentDisposition('a"b.txt')).toContain('filename="ab.txt"')
    })
  })
})
