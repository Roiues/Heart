import { build, context } from 'esbuild'
import { readFile, writeFile, mkdir } from 'node:fs/promises'

const opts = {
  entryPoints: ['src/main.js'],
  bundle: true,
  target: 'es2020',
  outfile: 'app.js',
  loader: { '.glsl': 'text' },
  charset: 'utf8',
}
if (process.argv.includes('--serve')) {
  const server = await context({ ...opts, write: false })
  const { host, port } = await server.serve({
    servedir: '.',
    host: '127.0.0.1',
    port: Number(process.env.PORT || 5186),
  })
  console.log('Afterglow · http://' + (host || '127.0.0.1') + ':' + port)
} else {
  const { outputFiles } = await build({ ...opts, minify: true, write: false })
  const template = await readFile('index.html', 'utf8')
  const html = template.replace(
    '<script src="./app.js"></script>',
    () => '<script>' + outputFiles[0].text + '</script>',
  )
  await mkdir('dist', { recursive: true })
  await writeFile('dist/index.html', html)
  console.log('dist/index.html · ' + Buffer.byteLength(html) + ' bytes · standalone')
}
