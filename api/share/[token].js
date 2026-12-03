const { handleShareSubmit } = require("../../lib/handlers");

module.exports = async (req, res) => {
  const token = (req.query && req.query.token) || req.url.split("?")[0].split("/").filter(Boolean).pop();
  await handleShareSubmit(req, res, token);
};
