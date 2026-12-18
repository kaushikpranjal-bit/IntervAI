const path = require('path');
const { Readable } = require('stream');
const mongoose = require('mongoose');
const mammoth = require('mammoth');
const { getAiServiceHeaders } = require('../../shared/utils/ai-service.utils');
const { ValidationError } = require('../../shared/errors/AppError');

const EXTRACTION_TIMEOUT_MS = 15000;
const GRIDFS_BUCKET_NAME = 'resumes';

function getResumeBucket() {
  if (!mongoose.connection || mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
    throw new Error('Database connection is not ready for GridFS resume storage.');
  }
  return new mongoose.mongo.GridFSBucket(mongoose.connection.db, {
    bucketName: GRIDFS_BUCKET_NAME
  });
}

async function saveBufferToGridFS(buffer, { filename, contentType, metadata = {} }) {
  const bucket = getResumeBucket();
  return new Promise((resolve, reject) => {
    const uploadStream = bucket.openUploadStream(filename, {
      contentType: contentType || 'application/octet-stream',
      metadata
    });
    const readable = Readable.from(buffer);
    readable.on('error', reject);
    uploadStream.on('error', reject);
    uploadStream.on('finish', () => resolve(uploadStream.id));
    readable.pipe(uploadStream);
  });
}

async function getResumeGridFSStream(fileId) {
  const bucket = getResumeBucket();
  const objectId = typeof fileId === 'string' ? new mongoose.Types.ObjectId(fileId) : fileId;
  const files = await bucket.find({ _id: objectId }).limit(1).toArray();
  if (!files || files.length === 0) {
    return null;
  }
  return {
    fileDoc: files[0],
    stream: bucket.openDownloadStream(objectId)
  };
}

async function deleteResumeFromGridFS(fileId) {
  if (!fileId) return;
  try {
    const bucket = getResumeBucket();
    const objectId = typeof fileId === 'string' ? new mongoose.Types.ObjectId(fileId) : fileId;
    await bucket.delete(objectId);
  } catch (_) {
    // Ignore missing file errors on cleanup
  }
}

function validateFileSignature(buffer, ext) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) {
    throw new ValidationError('Uploaded file is empty or corrupted.');
  }
  if (ext === '.pdf') {
    const header = buffer.subarray(0, 5).toString('ascii');
    if (header !== '%PDF-') {
      throw new ValidationError('Invalid PDF file signature.');
    }
  } else if (ext === '.docx') {
    // DOCX is a ZIP container starting with PK\x03\x04
    if (!(buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04)) {
      throw new ValidationError('Invalid DOCX file signature.');
    }
  } else if (['.txt', '.md', '.text'].includes(ext)) {
    if (buffer.includes(0x00)) {
      throw new ValidationError('Invalid text resume: binary null bytes detected.');
    }
  } else {
    throw new ValidationError('Only PDF, DOCX, TXT, and MD resumes are supported.');
  }
}

function withTimeout(promise, ms, message) {
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timer));
}

/**
 * Redacts personal contact details (emails, phone numbers) before sending resume
 * text to an external LLM provider.
 */
function minimizeResumePii(rawText) {
  return String(rawText || '')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]')
    .replace(/(?:\+?\d{1,3}[-.\s]?)?(?:\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4})/g, '[REDACTED_PHONE]')
    .slice(0, 20000);
}

async function extractTextFromResumeBuffer(buffer, originalName, mimeType) {
  const ext = path.extname(originalName || '').toLowerCase();
  const allowedExts = ['.pdf', '.docx', '.txt', '.md', '.text'];
  const allowedMimes = [
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/msword',
    'application/octet-stream',
    'text/plain',
    'text/markdown'
  ];

  if (!allowedExts.includes(ext) || (!allowedMimes.includes(mimeType) && !String(mimeType || '').includes('text'))) {
    throw new ValidationError('Only PDF, DOCX, TXT, and MD resumes are supported.');
  }

  validateFileSignature(buffer, ext);

  let extractedText = '';
  if (ext === '.pdf') {
    const { PDFParse } = require('pdf-parse');
    const parser = new PDFParse({ data: buffer });
    try {
      const pdfData = await withTimeout(parser.getText(), EXTRACTION_TIMEOUT_MS, 'PDF extraction timed out');
      extractedText = String(pdfData?.text || '').trim();
    } finally {
      await parser.destroy().catch(() => {});
    }
  } else if (ext === '.docx') {
    const docxData = await withTimeout(
      mammoth.extractRawText({ buffer }),
      EXTRACTION_TIMEOUT_MS,
      'DOCX extraction timed out'
    );
    extractedText = String(docxData?.value || '').trim();
  } else {
    extractedText = buffer.toString('utf8').trim();
  }

  if (!extractedText || extractedText.length < 10) {
    throw new ValidationError('The uploaded document appears to be empty or unreadable.');
  }

  return { ext, extractedText };
}

async function parseResumeWithAiService(extractedText) {
  const minimizedText = minimizeResumePii(extractedText);
  const aiResponse = await fetch(`${process.env.AI_MONITORING_URL || 'http://localhost:5050'}/api/ai/parse-resume`, {
    method: 'POST',
    headers: getAiServiceHeaders(),
    signal: AbortSignal.timeout(30000),
    body: JSON.stringify({ text: minimizedText })
  });
  const aiResult = await aiResponse.json();
  if (!aiResponse.ok || !aiResult.success || !aiResult.data?.resume) {
    throw new Error('AI resume parsing did not return structured data');
  }
  return aiResult.data.resume;
}

module.exports = {
  validateFileSignature,
  minimizeResumePii,
  extractTextFromResumeBuffer,
  parseResumeWithAiService,
  saveBufferToGridFS,
  getResumeGridFSStream,
  deleteResumeFromGridFS
};
