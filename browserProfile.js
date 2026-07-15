const path = require("path");

function getBrowserProfileDir() {
  const configured = process.env.PDF_MACRO_PROFILE_DIR;
  return configured ? path.resolve(configured) : path.join(__dirname, ".pdf-macro-profile");
}

module.exports = { getBrowserProfileDir };
