import { COMPONENTS } from '@ludra/core';
for (const name of ['transform','body','sprite','platformer','collectible','goal','camera']) {
  const spec = COMPONENTS[name];
  console.log(name, '=>', Object.keys(spec?.fields ?? {}).join(', '));
}
