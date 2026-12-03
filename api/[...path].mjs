import { handleRequest } from '../dist/server/index.js';

export default {
  fetch(request) {
    return handleRequest(request, process.env, true);
  },
};
