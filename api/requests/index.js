const { handleRequestsCollection } = require("../../lib/handlers");

module.exports = async (req, res) => {
  await handleRequestsCollection(req, res);
};
