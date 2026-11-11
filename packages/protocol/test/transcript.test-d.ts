import { expectTypeOf } from 'vitest'
import type { TranscriptEvent, TranscriptEventKind, TranscriptEventOf } from '@mishu/protocol'

expectTypeOf<TranscriptEvent['kind']>().toEqualTypeOf<TranscriptEventKind>()
expectTypeOf<'assistant.delta'>().toExtend<TranscriptEventKind>()
expectTypeOf<'assistant.chunk'>().not.toExtend<TranscriptEventKind>()

expectTypeOf<TranscriptEventOf<'assistant.delta'>>().toHaveProperty('text')
expectTypeOf<TranscriptEventOf<'tool.end'>>().toHaveProperty('ok')
expectTypeOf<TranscriptEventOf<'tool.end'>>().not.toHaveProperty('status')
