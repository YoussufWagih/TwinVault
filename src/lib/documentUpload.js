export function createDocumentUpload(file, organizationId, userId, uploadId) {
  const safeFilename = file.name
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/\.{2,}/g, '_')
    .slice(-120) || 'invoice';

  return {
    file,
    userId,
    organizationId,
    storagePath: `${organizationId}/${userId}/${uploadId}-${safeFilename}`,
    storageAttempted: false,
    stored: false,
  };
}

export async function finishDocumentUpload(attempt, { upload, register }) {
  const { file, organizationId, storagePath } = attempt;
  if (!attempt.stored) {
    const wasAttempted = attempt.storageAttempted;
    attempt.storageAttempted = true;
    const { error } = await upload(storagePath, file, { contentType: file.type, upsert: false });
    // The first request may have completed without reaching the browser. Only
    // reuse a conflict on a retry of the same unique path and exact File.
    const alreadyExists = error?.code === 'ResourceAlreadyExists'
      || error?.code === 'KeyAlreadyExists'
      || String(error?.statusCode) === '409' || error?.status === 409;
    if (error && !(wasAttempted && alreadyExists)) {
      throw error;
    }
    attempt.stored = true;
  }

  // A failed response doesn't mean registration failed. Never delete the
  // original here; retrying the same key also recovers a committed registration.
  const registered = await register({
    organizationId,
    storagePath,
    originalFilename: file.name,
    contentType: file.type,
    sizeBytes: file.size,
  });
  if (!registered?.document?.id) throw new Error('Document registration was not confirmed.');
  return registered.document;
}
