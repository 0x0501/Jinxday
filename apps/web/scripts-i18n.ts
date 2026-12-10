import { compile } from '@inlang/paraglide-js'
import { paraglideOptions } from './paraglide.options'

await compile({ ...paraglideOptions, strategy: [...paraglideOptions.strategy] })
console.log('paraglide: compiled messages to', paraglideOptions.outdir)
