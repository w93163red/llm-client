import { expectTypeOf } from 'vitest'
import type { TranscriptEventKind, TranscriptEventOf } from '@mishu/protocol'

expectTypeOf<'assistant.delta'>().toExtend<TranscriptEventKind>()
expectTypeOf<'assistant.chunk'>().not.toExtend<TranscriptEventKind>()

expectTypeOf<TranscriptEventOf<'assistant.delta'>>().toHaveProperty('text')
expectTypeOf<TranscriptEventOf<'tool.end'>>().toHaveProperty('ok')
expectTypeOf<TranscriptEventOf<'tool.end'>>().not.toHaveProperty('status')
