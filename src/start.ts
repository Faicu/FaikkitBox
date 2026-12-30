import { createCsrfMiddleware, createStart, createMiddleware } from "@tanstack/react-start";

import { renderErrorPage } from "./lib/errors/error-page";
import { logError } from "./lib/errors/error-log";
import { withoutConsoleCapture } from "./lib/errors/console-capture";

const errorMiddleware = createMiddleware().server(async ({ next }) => {
  try {
    return await next();
  } catch (error) {
    if (error != null && typeof error === "object" && "statusCode" in error) {
      throw error;
    }
    withoutConsoleCapture(() => console.error(error));
    logError("server-fn", error);
    return new Response(renderErrorPage(), {
      status: 500,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
});

// Server function-urile acceptă doar cereri din propria pagină. Cu un start.ts
// propriu, TanStack nu mai pune protecția implicită. `origin` compară doar
// host-ul (pentru browserele fără Sec-Fetch-Site): prin tunel, cererea ajunge
// pe http, iar pagina e pe https.
const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === "serverFn",
  origin: (origin, { request }) => URL.parse(origin)?.host === request.headers.get("host"),
});

export const startInstance = createStart(() => ({
  requestMiddleware: [errorMiddleware, csrfMiddleware],
}));
