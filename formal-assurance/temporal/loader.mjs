// Lets plain Node import the TypeScript governance files exactly as they are.
// The services import "./core" without an extension, which Node does not resolve.
// This hook tries .ts and .js. It reads nothing else and changes no file.
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
export async function resolve(specifier, context, next) {
  if ((specifier.startsWith('.') || specifier.startsWith('/')) && context.parentURL?.startsWith('file:')) {
    const base = new URL(specifier, context.parentURL);
    const path = fileURLToPath(base);
    for (const candidate of [path, path.replace(/\\.js$/, '.ts'), path + '.ts', path + '.js']) {
      if (existsSync(candidate) && !candidate.endsWith('/')) {
        try { if (!(await import('node:fs')).statSync(candidate).isDirectory()) return next(new URL('file://' + candidate).href, context); } catch {}
      }
    }
  }
  return next(specifier, context);
}
`), import.meta.url);
