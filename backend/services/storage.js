const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const multer = require("multer");
const cloudinary = require("cloudinary").v2;

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const MAX_FILES = 5;
const UPLOAD_ROOT = path.join(__dirname, "..", "uploads");

// Allowed types: the declared MIME must match the file's magic bytes (#138),
// and the stored extension comes from this table, never from the client.
const startsWith = (buf, bytes, offset = 0) => bytes.every((b, i) => buf[offset + i] === b);
const ZIP = [0x50, 0x4b, 0x03, 0x04];
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]; // legacy Office
const isZip = (b) => startsWith(b, ZIP);
const isOle = (b) => startsWith(b, OLE);
const utf8 = new TextDecoder("utf-8", { fatal: true });
const isText = (b) => {
    if (b.includes(0)) return false;
    try { utf8.decode(b); return true; } catch { return false; }
};
const ALLOWED_TYPES = {
    "image/jpeg": { ext: ".jpg", check: (b) => startsWith(b, [0xff, 0xd8, 0xff]) },
    "image/png": { ext: ".png", check: (b) => startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
    "image/gif": { ext: ".gif", check: (b) => startsWith(b, [0x47, 0x49, 0x46, 0x38]) },
    "image/webp": { ext: ".webp", check: (b) => startsWith(b, [0x52, 0x49, 0x46, 0x46]) && startsWith(b, [0x57, 0x45, 0x42, 0x50], 8) },
    "application/pdf": { ext: ".pdf", check: (b) => startsWith(b, [0x25, 0x50, 0x44, 0x46, 0x2d]) },
    "application/msword": { ext: ".doc", check: isOle },
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": { ext: ".docx", check: isZip },
    "application/vnd.ms-excel": { ext: ".xls", check: isOle },
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": { ext: ".xlsx", check: isZip },
    "application/vnd.ms-powerpoint": { ext: ".ppt", check: isOle },
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": { ext: ".pptx", check: isZip },
    "text/plain": { ext: ".txt", check: isText },
    "text/csv": { ext: ".csv", check: isText },
    "application/zip": { ext: ".zip", check: isZip },
    "application/x-zip-compressed": { ext: ".zip", check: isZip },
};

/** True when the buffer really is the declared, allowed type. */
const contentMatchesType = (file) => Boolean(ALLOWED_TYPES[file.mimetype]?.check(file.buffer));


const useCloudinary = [
    "CLOUDINARY_CLOUD_NAME",
    "CLOUDINARY_API_KEY",
    "CLOUDINARY_API_SECRET",
].every((k) => process.env[k]?.trim());

if (useCloudinary) {
    cloudinary.config({
        cloud_name: process.env.CLOUDINARY_CLOUD_NAME.trim(),
        api_key: process.env.CLOUDINARY_API_KEY.trim(),
        api_secret: process.env.CLOUDINARY_API_SECRET.trim(),
    });
} else {
    fs.mkdirSync(UPLOAD_ROOT, { recursive: true });
    console.warn("[storage] provider: disque local (Cloudinary non configuré)");
    if (process.env.NODE_ENV === "production") {
        console.error("[storage] ATTENTION : stockage local en production (fichiers éphémères)");
    }
}

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_FILE_SIZE, files: MAX_FILES },
    fileFilter: (req, file, cb) => {
        if (ALLOWED_TYPES[file.mimetype]) return cb(null, true);
        cb(new Error("Type de fichier non autorisé."));
    },
});

function wrap(handler) {
    return (req, res, next) => {
        handler(req, res, (err) => {
        if (!err) {
            const files = req.files || (req.file ? [req.file] : []);
            if (files.every(contentMatchesType)) return next();
            return res.status(400).json({ error: "Le contenu du fichier ne correspond pas à son type." });
        }
        const message =
            err.code === "LIMIT_FILE_SIZE"
            ? "Fichier trop volumineux (10 Mo max)."
            : err.code === "LIMIT_FILE_COUNT" || err.code === "LIMIT_UNEXPECTED_FILE"
                ? `Trop de fichiers (${MAX_FILES} max).`
                : err.message;
        res.status(400).json({ error: message });
        });
    };
}

const single = (field = "file") => wrap(upload.single(field));
const many = (field = "files", max = MAX_FILES) => wrap(upload.array(field, max));

async function saveFile(file, folder) {
    const isImage = file.mimetype.startsWith("image/");
    const base = {
        isImage,
        filename: file.originalname,
        mimeType: file.mimetype,
        size: file.size,
    };

    if (useCloudinary) {
        const result = await new Promise((resolve, reject) => {
            cloudinary.uploader
                .upload_stream(
                    { folder: `hei-stdhub/${folder}`, resource_type: "auto" },
                    (err, res) => (err ? reject(err) : resolve(res)),
                )
                .end(file.buffer);
        });
        return {
            ...base,
            url: result.secure_url,
            key: result.public_id,
            resourceType: result.resource_type,
        };
    }

    const name = crypto.randomBytes(16).toString("hex") + ALLOWED_TYPES[file.mimetype].ext;
    const dir = path.join(UPLOAD_ROOT, folder);
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.writeFile(path.join(dir, name), file.buffer);
    const key = `${folder}/${name}`;
    return {
        ...base,
        url: `${process.env.PUBLIC_API_URL || ""}/uploads/${key}`,
        key,
        resourceType: isImage ? "image" : "raw",
    };
}

async function removeFile(key, resourceType = "image") {
    if (!key) return;
    try {
        if (useCloudinary) {
            await cloudinary.uploader.destroy(key, { resource_type: resourceType });
        } else {
            const target = path.resolve(UPLOAD_ROOT, key);
            if (!target.startsWith(UPLOAD_ROOT + path.sep)) return;
            await fs.promises.unlink(target);
        }
    } catch (e) {
        console.warn("[storage] removeFile:", e.message);
    }
}

module.exports = { single, many, saveFile, removeFile, contentMatchesType };