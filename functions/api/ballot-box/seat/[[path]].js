import { handleRequest } from "../../../_lib/ballot/app.mjs";

export function onRequest(context) {
  return handleRequest(context.request, context.env);
}
