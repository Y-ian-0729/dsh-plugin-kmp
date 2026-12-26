// Compare the checked-in matrix with public release records. A network failure
// or a release tag we cannot interpret must never shrink the target list.
import {readFileSync,writeFileSync} from 'node:fs'
const file=new URL('../versions.json',import.meta.url)
const known=JSON.parse(readFileSync(file,'utf8'))
const format=/^\d+\.\d+\.\d+(?:-(?:rc|alpha|beta)\.\d+)?$/
async function json(url){
  const result=await fetch(url,{headers:{'user-agent':'KMP-DSH-release-check'},signal:AbortSignal.timeout(30000)})
  if(!result.ok)throw new Error('获取发布记录失败 '+result.status+' '+url)
  return result.json()
}
async function github(){
  const versions=new Set()
  for(let page=1;;page++){
    const entries=await json('https://api.github.com/repos/deepseek-ai/deepseek-harness/releases?per_page=100&page='+page)
    for(const {tag_name,draft} of entries){
      if(!draft&&tag_name.startsWith('dsh-v'))versions.add(tag_name.slice(5))
    }
    if(entries.length<100)return versions
  }
}
const [releases,registry]=await Promise.all([github(),json('https://registry.npmjs.org/@deepseek-ai%2fdsh')])
const published=new Set([...releases,...Object.keys(registry.versions)])
if(releases.size===0||!Object.keys(registry.versions).length)throw Error('发布记录为空，请核对来源')
for(const version of published)if(!format.test(version))throw Error('需要核对新的版本命名格式 '+version)
const added=[...published].filter(v=>!known.includes(v))
const historical=known.filter(v=>!published.has(v))
console.log('GitHub '+releases.size+'，npm '+Object.keys(registry.versions).length+'，合计去重 '+published.size)
if(historical.length)console.warn('保留已不在发布记录中的版本',historical)
if(!added.length){
  console.log('当前版本清单已覆盖所有公开目标')
}else{
  console.log('新增版本',added)
  if(process.argv.includes('--update')){
    const sorted=[...new Set([...known,...added])].sort(new Intl.Collator('en',{numeric:true}).compare)
    writeFileSync(file,JSON.stringify(sorted,null,2)+'\n')
    console.log('已只更新版本清单。请核实新增版本的宿主接口和注入依赖，并运行 npm run release 和真实宿主测试。')
  }else{
    console.log('运行 node scripts/versions.mjs --update 可合并新增版本')
    process.exitCode=1
  }
}
