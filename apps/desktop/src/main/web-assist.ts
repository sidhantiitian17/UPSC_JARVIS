import type { WebContents } from 'electron'

const selectors = new Map([
  ['https://chatgpt.com', '[data-message-author-role="assistant"]'],
  [
    'https://claude.ai',
    '[data-is-streaming] .font-claude-response, .font-claude-response, [data-testid="assistant-message"]'
  ],
  [
    'https://gemini.google.com',
    'model-response message-content, model-response .model-response-text'
  ]
])

export async function captureReply(page: WebContents): Promise<string> {
  const address = page.getURL()
  const selector = selectors.get(new URL(address).origin)
  if (!selector) return ''
  const code = `(()=>{
 if(location.href!==${JSON.stringify(address)})return ''
 const reply=Array.from(document.querySelectorAll(${JSON.stringify(selector)})).filter(el=>el.checkVisibility({visibilityProperty:true})).at(-1)
 if(!reply)return ''
 const blocks=reply.querySelectorAll('h1,h2,h3,h4,pre,p,li')
 if(!blocks.length)return reply.innerText.trim().slice(0,30000)
 return Array.from(blocks).filter(b=>!b.parentElement.closest('li,pre')&&b.checkVisibility()).map(b=>{
 const text=b.innerText.trim()
 if(b.tagName==='PRE')return '~~~\\n'+text+'\\n~~~'
 if(b.tagName==='LI')return '- '+text
 if(b.tagName.startsWith('H'))return '#'.repeat(Number(b.tagName[1]))+' '+text
 return text
 }).join('\\n\\n').slice(0,30000)
 })()`
  const value = await page.executeJavaScriptInIsolatedWorld(1001, [{ code }])
  return !page.isDestroyed() && address === page.getURL() && typeof value === 'string' ? value : ''
}
