import { createApp } from "./app.js";

const port = Number(process.env.PORT ?? 8000);
createApp().app.listen(port, () => console.log(`Alcovia tool layer listening on http://localhost:${port}`));
