// Tutor chat endpoint. All logic lives in server/tutor-core.js so it can be tested without a network.
const core = require('../../server/tutor-core.js');

exports.handler = async (event) => core.handler(event, process.env, { fetch, now: () => Date.now() });
