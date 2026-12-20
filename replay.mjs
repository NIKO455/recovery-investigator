import {investigate} from './engine.mjs';
console.log(JSON.stringify(investigate(Number(process.argv[2])), null, 2));
