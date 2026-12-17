import 'reflect-metadata';
import { readdirSync, statSync } from 'fs';
import { join } from 'path';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';

function controllerFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== '__tests__') controllerFiles(p, out);
    } else if (/\.controller\.ts$/.test(name)) out.push(p);
  }
  return out;
}

type Ctor = { prototype: Record<string, object> };

export interface ControllerRoute {
  method: string;
  path: string;
  /** Metadata set on the handler, or else on its controller (as Reflector.getAllAndOverride reads it). */
  meta: <T>(key: string) => T | undefined;
  /** The guards of the handler and its controller. */
  guards: unknown[];
}

/** Every route of every *.controller.ts under src, for tests about who may reach what. */
export function controllerRoutes(): ControllerRoute[] {
  const routes: ControllerRoute[] = [];
  for (const file of controllerFiles(join(__dirname, '..', '..'))) {
    const mod: Record<string, unknown> = require(file);
    for (const cls of Object.values(mod).filter((v): v is Ctor => typeof v === 'function')) {
      const prefix = Reflect.getMetadata(PATH_METADATA, cls);
      if (prefix === undefined) continue; // not a controller
      for (const key of Object.getOwnPropertyNames(cls.prototype)) {
        const handler = cls.prototype[key];
        const method = Reflect.getMetadata(METHOD_METADATA, handler);
        if (method === undefined) continue;
        const sub = Reflect.getMetadata(PATH_METADATA, handler);
        routes.push({
          method: RequestMethod[method],
          path: `/${[prefix, sub].filter((x) => x && x !== '/').join('/')}`,
          meta: (k) => Reflect.getMetadata(k, handler) ?? Reflect.getMetadata(k, cls),
          guards: [handler, cls].flatMap((t) => (Reflect.getMetadata('__guards__', t) as unknown[]) ?? []),
        });
      }
    }
  }
  return routes;
}
