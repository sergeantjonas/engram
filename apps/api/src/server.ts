import { start } from '@vyoh/server';
import { buildApp } from './app.ts';

// Away from 3000, which every other Node project on a laptop also wants. It is
// in the callback address of the OAuth app, so moving it is not free.
process.env.PORT ||= '2012';

await start(buildApp());
