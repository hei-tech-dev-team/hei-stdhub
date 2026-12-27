/**
 * Maximum lengths of text fields, in characters (#140). The API rejects longer
 * values (backend/middleware/validate.js); the forms use them as `maxLength`.
 * They fit the database columns; 128 caps the password hashed by bcrypt.
 */
module.exports = {
  LIMITS: {
    ref: 20,
    name: 100,
    email: 150,
    pseudo: 50,
    password: 128,
    loginIdentifier: 150,
    inviteCode: 50,
    twoFactorCode: 20,
    message: 2000,
    postTitle: 150,
    postContent: 5000,
    title: 255,
    description: 5000,
    reportMessage: 2000,
    reportNote: 3000,
    reportRoute: 255,
    reportVersion: 64,
    reportBrowser: 120,
    reportErrorId: 64,
    justification: 2000,
    ue: 30,
    supportLabel: 255,
    supportUrl: 500,
    search: 100,
    siteNotice: 300,
    moderationReason: 300,
  },
};
