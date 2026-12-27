import {matPDF} from '../src/mat.js';import fs from 'fs';fs.writeFileSync(process.argv[2] || 'mat/marker-mat-A4.pdf',matPDF(),'latin1');
