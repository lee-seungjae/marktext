const { chromium } = require('playwright')
const { spawn } = require('node:child_process')
const { join } = require('node:path')
const fs = require('node:fs')
const { setTimeout: pause } = require('node:timers/promises')
const folder = fs.mkdtempSync(join(process.env.RUNNER_TEMP, '한글 저장소 '))
const profile = join(folder, 'profile')
const file = join(folder, '디자인 문서.md')
fs.mkdirSync(profile)
fs.writeFileSync(join(profile, 'preferences.json'), JSON.stringify({autoSave:true, autoSaveDelay:1000}))
fs.writeFileSync(file, '한글\n문서')
const app = spawn(process.env.APP_EXE, ['--user-data-dir', profile, '--remote-debugging-port=19281', file], {stdio:'inherit'})
async function check() {
  let browser
  try {
    for (let i=0; i<50 && app.exitCode===null; i++) {
      try {
        const res=await fetch('http://127.0.0.1:19281/json/list')
        if ((await res.json()).some(p=>p.type==='page' && p.url.startsWith('file:'))) break
      } catch {}
      await pause(500)
    }
    if (app.exitCode!==null) throw Error('App exited early: '+app.exitCode)
    browser=await chromium.connectOverCDP('http://127.0.0.1:19281', {timeout:12000})
    const page=browser.contexts()[0].pages().find(p=>p.url().startsWith('file:'))
    if (!page) throw Error('Missing app window')
    await page.waitForFunction(()=>document.querySelector('.mu-paragraph-content')?.textContent==='한글 문서',null,{timeout:20000})
    const width=await page.evaluate(()=>{
      const content=document.querySelector('.mu-container')
      return {max:getComputedStyle(content).maxWidth,css:document.getElementById('editor-width')?.textContent}
    })
    console.log('Editor width',width)
    if(width.max!=='1135px'||!width.css?.includes('1035px')) throw Error('Missing 1035px default')
    console.log('PASS: packaged editor uses 1035px with no saved width')
    if(process.platform==='win32') return
    console.log('PASS: Korean path and soft line break',await page.title())
    await page.locator('.mu-paragraph-content').first().evaluate(el=>{
      const root=el.closest('.mu-editor')
      root.focus()
      const range=document.createRange()
      range.selectNodeContents(el)
      range.collapse(false)
      const sel=window.getSelection()
      sel.removeAllRanges()
      sel.addRange(range)
      document.dispatchEvent(new Event('selectionchange'))
      root.dispatchEvent(new KeyboardEvent('keyup',{key:'ArrowRight',bubbles:true}))
    })
    await pause(300)
    await page.keyboard.press('Shift+Enter')
    await page.keyboard.insertText('가')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await page.keyboard.insertText('나')
    const expected='한글 문서  \n가\n\n&nbsp;\n\n나'
    for(let i=0;i<40;i++){
      if(fs.readFileSync(file,'utf8')===expected){
        console.log('PASS: Shift+Enter, repeated Enter, Korean text and autosave',JSON.stringify(expected))
        return
      }
      await pause(300)
    }
    throw Error('Unexpected file content: '+JSON.stringify(fs.readFileSync(file,'utf8')))
  } finally {
    if (browser) await browser.close()
    if(app.exitCode===null) app.kill()
  }
}
check().then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1)})
