const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const multer = require("multer");
const cloudinary = require("cloudinary").v2;
const sharp = require("sharp");
const { byUser, consumeBudget } = require("./rateLimit");

const MB = 1024 * 1024;
const MAX_FILE_SIZE = 10 * MB;
const AVATAR_MAX_SIZE = 5 * MB;
const AVATAR_SIDE = 200;
const DAILY_QUOTA = 100 * MB;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_FILES = 5;
const UPLOAD_ROOT = path.join(__dirname, "..", "uploads");
const PRIVATE_UPLOAD_ROOT = path.join(__dirname, "..", "private-uploads");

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
        console.error("[storage] ATTENTION : Cloudinary non configuré, les envois de fichiers sont refusés");
    }
}

// Decoded images are far bigger than their file: cap the pixels (all frames included), and handle
// one image at a time with one thread, to fit the 512 MB of the Render free plan.
const MAX_PIXELS = 51_000_000; // 50 MP phone photos (8192x6144) still fit
const MAX_SIDE = 4096;
sharp.cache(false);
sharp.concurrency(1);
let imageQueue = Promise.resolve();

/** Re-encodes an image in its own format: applies the orientation, limits its size, drops EXIF/GPS and any trailing data. */
function cleanImage(buffer, side) {
    const job = imageQueue.then(() => {
        const size = side
            ? { width: side, height: side, fit: "cover" }
            : { width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true };
        return sharp(buffer, { animated: true, limitInputPixels: MAX_PIXELS })
            .autoOrient()
            .resize(size)
            .keepIccProfile()
            // optimizeCoding holds the whole image in memory: +450 MB on a 50 MP photo.
            .jpeg({ optimizeCoding: false, force: false })
            .gif({ effort: 1, force: false })
            .timeout({ seconds: 10 }) // a crafted file must not hold the queue
            .toBuffer();
    });
    imageQueue = job.catch(() => {});
    return job;
}

const FILE_ERRORS = {
    type: "Type de fichier non autorisé.",
    size: "Fichier trop volumineux (10 Mo max).",
    count: `Trop de fichiers (${MAX_FILES} max).`,
};
const AVATAR_ERRORS = {
    type: "Format d'image non autorisé (JPG, PNG, WEBP ou GIF).",
    size: "Image trop volumineuse (5 Mo max).",
    count: "Une seule image est autorisée.",
};

const REPORT_ERRORS = {
    type: "Format d'image non autorisé (JPG, PNG, WEBP ou GIF).",
    size: "Image trop volumineuse (10 Mo max).",
    count: "Trop de fichiers (3 max).",
};

const makeUpload = (accepts, maxSize, errors, maxFiles = MAX_FILES) =>
    multer({
        storage: multer.memoryStorage(),
        limits: { fileSize: maxSize, files: maxFiles },
        fileFilter: (req, file, cb) => (accepts(file.mimetype) ? cb(null, true) : cb(new Error(errors.type))),
    });
const isAllowed = (mime) => Boolean(ALLOWED_TYPES[mime]);
const upload = makeUpload(isAllowed, MAX_FILE_SIZE, FILE_ERRORS);
const avatarUpload = makeUpload((mime) => isAllowed(mime) && mime.startsWith("image/"), AVATAR_MAX_SIZE, AVATAR_ERRORS);
const reportUpload = makeUpload((mime) => isAllowed(mime) && mime.startsWith("image/"), MAX_FILE_SIZE, REPORT_ERRORS, 3);

/** Checks the uploaded files, then replaces images with their cleaned version. Must run after `auth`. */
async function processFiles(req, res, side) {
    const files = req.files || (req.file ? [req.file] : []);
    if (!files.length) return true;
    const refuse = (status, error) => {
        res.status(status).json({ error });
        return false;
    };

    // Render's disk is wiped on every restart: refuse rather than lose the file.
    if (!useCloudinary && process.env.NODE_ENV === "production")
        return refuse(503, "L'envoi de fichiers est indisponible pour le moment.");
    if (!files.every(contentMatchesType))
        return refuse(400, "Le contenu du fichier ne correspond pas à son type.");

    const bytes = files.reduce((total, f) => total + f.size, 0);
    if (!(await consumeBudget(`upload-bytes:${byUser(req)}`, bytes, DAILY_QUOTA, DAY_MS)))
        return refuse(429, "Limite de 100 Mo par jour atteinte, réessayez plus tard.");

    for (const file of files) {
        if (!file.mimetype.startsWith("image/")) continue;
        try {
            file.buffer = await cleanImage(file.buffer, side);
            file.size = file.buffer.length;
        } catch (e) {
            console.warn("[storage] image refusée:", e.message);
            return refuse(400, "Image illisible ou trop grande.");
        }
    }
    return true;
}

function wrap(handler, { errors = FILE_ERRORS, side } = {}) {
    return (req, res, next) => {
        handler(req, res, (err) => {
            if (err) {
                const message =
                    err.code === "LIMIT_FILE_SIZE"
                        ? errors.size
                        : err.code === "LIMIT_FILE_COUNT" || err.code === "LIMIT_UNEXPECTED_FILE"
                            ? errors.count
                            : err.message;
                return res.status(400).json({ error: message });
            }
            processFiles(req, res, side).then((ok) => ok && next(), next);
        });
    };
}

const single = (field = "file") => wrap(upload.single(field));
const many = (field = "files", max = MAX_FILES) => wrap(upload.array(field, max));
const avatar = () => wrap(avatarUpload.single("avatar"), { errors: AVATAR_ERRORS, side: AVATAR_SIDE });
const reportImages = () => wrap(reportUpload.array("files", 3), { errors: REPORT_ERRORS });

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

async function savePrivateFile(file, folder) {
    if (useCloudinary) {
        const result = await new Promise((resolve, reject) => {
            cloudinary.uploader
                .upload_stream(
                    { folder: `hei-stdhub-private/${folder}`, resource_type: "image", type: "private" },
                    (err, res) => (err ? reject(err) : resolve(res)),
                )
                .end(file.buffer);
        });
        return { key: result.public_id, resourceType: result.resource_type, size: file.size };
    }

    const ext = ALLOWED_TYPES[file.mimetype].ext;
    const name = crypto.randomBytes(16).toString("hex") + ext;
    const dir = path.join(PRIVATE_UPLOAD_ROOT, folder);
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.writeFile(path.join(dir, name), file.buffer);
    return { key: `${folder}/${name}`, resourceType: "image", size: file.size };
}

/** Local path for a private file, or a short-lived signed URL on Cloudinary. */
function privateFileTarget(key, resourceType = "image", mimeType = "image/jpeg") {
    if (useCloudinary) {
        const format = mimeType === "image/jpeg" ? "jpg" : mimeType.split("/")[1] || "jpg";
        return {
            url: cloudinary.utils.private_download_url(key, format, {
                type: "private",
                expires_at: Math.floor(Date.now() / 1000) + 60,
            }),
        };
    }
    const target = path.resolve(PRIVATE_UPLOAD_ROOT, key);
    if (!target.startsWith(PRIVATE_UPLOAD_ROOT + path.sep)) return null;
    return { path: target };
}

async function removePrivateFile(key, resourceType = "image") {
    if (!key) return;
    try {
        if (useCloudinary) {
            await cloudinary.uploader.destroy(key, { resource_type: resourceType, type: "private" });
        } else {
            const target = path.resolve(PRIVATE_UPLOAD_ROOT, key);
            if (!target.startsWith(PRIVATE_UPLOAD_ROOT + path.sep)) return;
            await fs.promises.unlink(target);
        }
    } catch (e) {
        if (e.code !== "ENOENT") console.warn("[storage] removePrivateFile:", e.message);
    }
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

/** Share of the Cloudinary plan already used, in percent. Null when not configured. */
async function usage() {
    if (!useCloudinary) return null;
    const { credits } = await cloudinary.api.usage({ timeout: 10_000 });
    if (typeof credits?.used_percent !== "number") throw new Error("Cloudinary answered without usage figures");
    return { credits: Math.floor(credits.used_percent) };
}

/** Avatars are only known by their URL: finds the file behind one of ours. */
async function removeAvatar(url) {
    const match = /\/((?:hei-stdhub\/)?avatars\/[\w-]+)(\.\w+)$/.exec(url || "");
    if (match) await removeFile(useCloudinary ? match[1] : match[1] + match[2]);
}

module.exports = {
    single,
    many,
    avatar,
    reportImages,
    saveFile,
    savePrivateFile,
    privateFileTarget,
    removePrivateFile,
    removeFile,
    removeAvatar,
    usage,
    contentMatchesType,
};