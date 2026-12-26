import {build} from 'esbuild'
import {readFileSync,writeFileSync,mkdirSync,readdirSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
process.chdir(fileURLToPath(new URL('../',import.meta.url)))
const pkg=JSON.parse(readFileSync('package.json','utf8'))
mkdirSync('lib',{recursive:true})
const css=['panel','frame'].map(n=>readFileSync('src/'+n+'.css','utf8')).join('\n')
const {outputFiles,metafile}=await build({entryPoints:['src/client.jsx'],bundle:true,write:false,minify:true,metafile:true,platform:'browser',target:'chrome116',format:'cjs',external:['react','react-dom'],define:{'process.env.NODE_ENV':'"production"'},legalComments:'inline'})
const packages=new Set(Object.keys(metafile.inputs).map(file=>file.match(/^(.+?\/)?node_modules\/(?:@[^/]+\/)?[^/]+/g)?.[0]).filter(Boolean))
// Keep license texts for everything bundled in the browser, including nested modules.
for(const file of Object.keys(metafile.inputs)){
  const pos=file.lastIndexOf('/node_modules/')
  if(pos>=0)packages.add(file.slice(0,pos+1)+file.slice(pos+1).match(/^node_modules\/(?:@[^/]+\/)?[^/]+/)[0])
}
writeFileSync('lib/THIRD_PARTY.txt',[...packages].sort().map(dir=>{
  const {name,version}=JSON.parse(readFileSync(dir+'/package.json','utf8'))
  const license=readdirSync(dir).find(n=>/^license(?:[-.]|$)/i.test(n))
  if(!license)throw Error('Missing bundled license: '+name)
  return name+' '+version+'\n\n'+readFileSync(dir+'/'+license,'utf8')
}).join('\n\n'))
const code=outputFiles[0].text
const bundle='window.__ModuleLoader__.load({id:'+JSON.stringify(pkg.name)+',factory:require=>{var module={exports:{}};var exports=module.exports;'+code+'\nreturn module.exports},meta:()=>({stylesheets:{"kmp.css":{text:()=>'+JSON.stringify(css)+'}}})});\n'
writeFileSync('lib/client.js',bundle)
await build({entryPoints:['src/host.js'],bundle:true,outfile:'lib/index.js',platform:'node',target:'node22',format:'esm'})
console.log('KMP · '+(Buffer.byteLength(bundle)/1024).toFixed(1)+' KiB')
