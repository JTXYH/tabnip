import { connection } from './shared.mjs'
const { origin, key } = connection()
console.log(origin + '/card#' + key)
