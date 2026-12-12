import { z } from 'zod'

export const PluginName = z
  .string()
  .regex(/^[a-z][a-z0-9-]{1,39}$/, 'lowercase letter first, then lowercase letters, digits or hyphens; 2 to 40 chars')
  .brand<'PluginName'>()
export type PluginName = z.infer<typeof PluginName>

export const HostApiVersion = z.templateLiteral([z.int().nonnegative(), '.', z.int().nonnegative()])
export type HostApiVersion = z.infer<typeof HostApiVersion>

const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/

export const BundlePath = z.string().refine(
  (path) =>
    path.startsWith('./') &&
    path
      .slice(2)
      .split('/')
      .every((segment) => segment !== '' && segment !== '.' && segment !== '..'),
  'must start with "./" and have no empty, "." or ".." segment',
)

export const ServiceName = z.string().regex(/^[a-zA-Z][a-zA-Z0-9]*$/, 'camelCase identifier')

export const Grants = z.object({
  tabs: z.array(z.object({ origin: z.string().min(1), methods: z.array(z.string().min(1)) })).optional(),
  kube: z.object({ contexts: z.array(z.string().min(1)), write: z.boolean() }).optional(),
  writes: z
    .array(z.object({ system: z.string().min(1), name: z.string().min(1), gate: z.enum(['card', 'human']) }))
    .optional(),
  human: z.boolean().optional(),
})
export type Grants = z.infer<typeof Grants>

export const PluginManifest = z
  .object({
    name: PluginName,
    version: z.string().regex(SEMVER, 'semver'),
    description: z.string().max(500).optional(),
    dependencies: z
      .record(z.string(), z.string())
      .refine((deps) => Object.keys(deps).length === 0, 'must be empty: bundles carry no package dependencies')
      .optional(),
    exports: z
      .strictObject({ '.': BundlePath.optional(), './client': BundlePath.optional(), './icon': BundlePath.optional() })
      .optional(),
    files: z.array(z.string().min(1)).max(200).optional(),
    mishu: z.object({
      manifestVersion: z.literal(1),
      bundle: z.object({ patch: BundlePath }),
      client: z.object({ platform: z.literal('web') }).optional(),
      minHostApi: HostApiVersion.optional(),
      grants: Grants.optional(),
      build: z
        .strictObject({ client: BundlePath.optional(), host: BundlePath.optional() })
        .refine((build) => build.client !== undefined || build.host !== undefined, 'needs a client or host entry')
        .optional(),
      builtin: z.object({ provides: z.array(ServiceName), inject: z.array(ServiceName) }).optional(),
    }),
  })
  .superRefine((manifest, ctx) => {
    const exported = manifest.exports ?? {}
    if (manifest.mishu.client && exported['./client'] === undefined) {
      ctx.addIssue({ code: 'custom', path: ['mishu', 'client'], message: 'requires a "./client" export' })
    }
    if (manifest.mishu.build?.client !== undefined && exported['./client'] === undefined) {
      ctx.addIssue({ code: 'custom', path: ['mishu', 'build', 'client'], message: 'requires a "./client" export' })
    }
    if (manifest.mishu.build?.host !== undefined && exported['.'] === undefined) {
      ctx.addIssue({ code: 'custom', path: ['mishu', 'build', 'host'], message: 'requires a "." export' })
    }
  })
export type PluginManifest = z.infer<typeof PluginManifest>
