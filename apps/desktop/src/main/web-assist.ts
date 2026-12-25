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
  const code = String.raw`(()=>{
 if(location.href!==${JSON.stringify(address)})return ''
 const reply=Array.from(document.querySelectorAll(${JSON.stringify(selector)})).filter(el=>el.checkVisibility({visibilityProperty:true})).at(-1)
 if(!reply)return ''
 function tableMarkdown(table) {
   const rows = Array.from(table.rows).filter(row => row.checkVisibility()).map(row =>
     Array.from(row.cells).filter(cell => cell.checkVisibility()).map(cell =>
       cell.innerText.trim().replaceAll('\\','\\\\').replaceAll('|','\\|').replaceAll('\n','<br>')
     )
   )
   if (!rows.length) return table.innerText
   const width = rows.reduce((max,row) => Math.max(max,row.length),0)
   const line = row => '| ' + row.join(' | ') + ' |'
   const lines = rows.map(line)
   lines.splice(1,0,line(Array(width).fill('---')))
   if (table.caption) lines.unshift(table.caption.innerText,'')
   return lines.join('\n')
 }
 function markdown(node) {
   if (node.nodeType === Node.TEXT_NODE) return node.textContent.replace(/\s+/g,' ')
   if (!(node instanceof HTMLElement) || node.hidden) return ''
   const display = getComputedStyle(node).display
   if (display !== 'contents' && !node.checkVisibility({visibilityProperty:true})) return ''
   if (node.tagName === 'BR') return '\n'
   let text
   if (node.tagName === 'TABLE') text = tableMarkdown(node)
   else if (node.tagName === 'PRE') text = '~~~\n'+node.innerText.trim()+'\n~~~'
   else if (node.tagName === 'LI') text = '- '+node.innerText.trim()
   else if (/^H[1-6]$/.test(node.tagName)) text = '#'.repeat(Number(node.tagName[1]))+' '+node.innerText.trim()
   else {
     text = Array.from(node.childNodes, markdown).join('')
     if (display === 'contents' || display.startsWith('inline')) return text
   }
   return '\n\n'+text.trim()+'\n\n'
 }
 const result = markdown(reply).trim().replace(/\n(?:[ \t]*\n){2,}/g,'\n\n')
 if(result.length>30000)throw Error('Reply too long')
 return result
 })()`
  const value = await page.executeJavaScriptInIsolatedWorld(1001, [{ code }])
  return !page.isDestroyed() && address === page.getURL() && typeof value === 'string' ? value : ''
}
