import { describe, expect, it } from 'vitest'
import { isNativePosixClaudeHeader } from './direct-claude-pty'

describe('direct Claude native executable detection', () => {
  it('recognizes ELF and Mach-O and refuses scripts or short files', () => {
    expect(isNativePosixClaudeHeader(Buffer.from([0x7f, 0x45, 0x4c, 0x46]))).toBe(true)
    expect(isNativePosixClaudeHeader(Buffer.from([0xcf, 0xfa, 0xed, 0xfe]))).toBe(true)
    expect(isNativePosixClaudeHeader(Buffer.from('#!/bin/sh'))).toBe(false)
    expect(isNativePosixClaudeHeader(Buffer.from([0x7f, 0x45]))).toBe(false)
  })
})
