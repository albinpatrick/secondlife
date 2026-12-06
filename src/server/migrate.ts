import { migrate } from './db.ts';
const applied = migrate();
console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database already up to date.');
