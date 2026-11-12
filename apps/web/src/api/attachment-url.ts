export const ATTACHMENTS_PATH = '/api/attachments'

export const attachmentUrl = (id: string): string => `${ATTACHMENTS_PATH}/${encodeURIComponent(id)}`
