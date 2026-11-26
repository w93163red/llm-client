#!/usr/bin/env node
import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { scriptedProvider } from './faux.ts'
import { createSdkHost } from './sdk.ts'
import { serve } from './serve.ts'

const modelRuntime = await ModelRuntime.create()
modelRuntime.registerNativeProvider(scriptedProvider().provider)
await modelRuntime.refresh({ allowNetwork: false })
serve(await createSdkHost({ modelRuntime }))
