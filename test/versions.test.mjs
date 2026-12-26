import {readFileSync} from 'node:fs'
import {manifest} from '../scripts/targets.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'

const source=file=>JSON.parse(readFileSync(new URL('../'+file,import.meta.url),'utf8'))
const hosts=source('versions.json')
const pkg=source('package.json')
test('every known DSH release has a unique sorted target and an applicable dependency list',()=>{
  assert.equal(new Set(hosts).size,hosts.length)
  const collator=new Intl.Collator('en',{numeric:true})
  assert.deepEqual(hosts,[...hosts].sort(collator.compare))
  for(const version of ['0.3.0-rc.4','0.3.0-rc.5','0.4.0-alpha.1','0.4.0-alpha.2','0.4.0-alpha.3','0.4.0-rc.1']){
    assert.ok(hosts.includes(version))
  }
  for(const host of hosts){
    const inject=manifest(pkg,host).dsh.client.inject
    assert.ok(inject.includes('@deepseek-ai/dsh-client-ui-conversation'))
    assert.ok(inject.includes('@deepseek-ai/dsh-api-remotes'))
    assert.equal(inject.includes('@deepseek-ai/dsh-client-ui-chat'),collator.compare(host,'0.1.2-alpha.1')>=0)
    assert.equal(inject.includes('@deepseek-ai/dsh-client-ui-sidebar-right'),collator.compare(host,'0.1.5-alpha.1')>=0)
  }
})
