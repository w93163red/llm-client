#!/usr/bin/env node
import { serve } from './serve.ts'
import { createSdkHost } from './sdk.ts'

serve(await createSdkHost())
