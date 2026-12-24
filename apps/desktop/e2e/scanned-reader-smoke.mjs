/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JS native smoke script */
import { writeFileSync } from 'node:fs'
import path from 'node:path'

// Synthetic one-page scans: a black rectangle on white over an invisible OCR text layer, as in
// many scanned books. PDF.js draws these encodings only with its separately loaded decoders.
const CCITT = [
  'JVBERi0xLjUKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjIgMCBvYmoKPDwg',
  'L1R5cGUgL1BhZ2VzIC9LaWRzIFszIDAgUl0gL0NvdW50IDEgPj4KZW5kb2JqCjMgMCBvYmoKPDwgL1R5cGUgL1BhZ2Ug',
  'L1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCA2MTIgNzkyXSAvQ29udGVudHMgNCAwIFIgL1Jlc291cmNlcyA8PCAv',
  'WE9iamVjdCA8PCAvSSA1IDAgUiA+PiAvRm9udCA8PCAvRjEgNiAwIFIgPj4gPj4gPj4KZW5kb2JqCjQgMCBvYmoKPDwg',
  'L0xlbmd0aCAyNzQgPj4Kc3RyZWFtCnEgNDAwIDAgMCAyMDAgMTAwIDQwMCBjbSAvSSBEbyBRIEJUIDMgVHIgL0YxIDEw',
  'IFRmIDYwIDMwMCBUZCAoU3ludGhldGljIE9DUiB0ZXh0IGxheWVyIGJlaGluZCBhIHNjYW5uZWQgcGFnZSBpbWFnZSwg',
  'bG9uZyBlbm91Z2ggdG8gYmUgaW5kZXhlZCBhcyByZWFkYWJsZSB0ZXh0LikgVGogMCAtMTQgVGQgKEEgc2Vjb25kIGlu',
  'dmVudGVkIGxpbmUga2VlcHMgdGhpcyBmaXh0dXJlIGNsZWFybHkgYWJvdmUgdGhlIHNjYW5uZWQgcGFnZSB0aHJlc2hv',
  'bGQgdXNlZCBoZXJlLikgVGogRVQKZW5kc3RyZWFtCmVuZG9iago1IDAgb2JqCjw8IC9UeXBlIC9YT2JqZWN0IC9TdWJ0',
  'eXBlIC9JbWFnZSAvV2lkdGggMTYwIC9IZWlnaHQgODAgL0NvbG9yU3BhY2UgL0RldmljZUdyYXkgL0JpdHNQZXJDb21w',
  'b25lbnQgMSAvRmlsdGVyIC9DQ0lUVEZheERlY29kZSAvRGVjb2RlUGFybXMgPDwgL0sgLTEgL0NvbHVtbnMgMTYwIC9S',
  'b3dzIDgwIC9CbGFja0lzMSBmYWxzZSA+PiAvTGVuZ3RoIDQ0ID4+CnN0cmVhbQomoZANX////yGja1//////////////',
  '///////////////////4////8AEAEAplbmRzdHJlYW0KZW5kb2JqCjYgMCBvYmoKPDwgL1R5cGUgL0ZvbnQgL1N1YnR5',
  'cGUgL1R5cGUxIC9CYXNlRm9udCAvSGVsdmV0aWNhID4+CmVuZG9iagp4cmVmCjAgNwowMDAwMDAwMDAwIDY1NTM1IGYg',
  'CjAwMDAwMDAwMDkgMDAwMDAgbiAKMDAwMDAwMDA1OCAwMDAwMCBuIAowMDAwMDAwMTE1IDAwMDAwIG4gCjAwMDAwMDAy',
  'NjUgMDAwMDAgbiAKMDAwMDAwMDU5MCAwMDAwMCBuIAowMDAwMDAwODY4IDAwMDAwIG4gCnRyYWlsZXIKPDwgL1NpemUg',
  'NyAvUm9vdCAxIDAgUiA+PgpzdGFydHhyZWYKOTM4CiUlRU9GCg=='
].join('')
const JPX = [
  'JVBERi0xLjUKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjIgMCBvYmoKPDwg',
  'L1R5cGUgL1BhZ2VzIC9LaWRzIFszIDAgUl0gL0NvdW50IDEgPj4KZW5kb2JqCjMgMCBvYmoKPDwgL1R5cGUgL1BhZ2Ug',
  'L1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCA2MTIgNzkyXSAvQ29udGVudHMgNCAwIFIgL1Jlc291cmNlcyA8PCAv',
  'WE9iamVjdCA8PCAvSSA1IDAgUiA+PiAvRm9udCA8PCAvRjEgNiAwIFIgPj4gPj4gPj4KZW5kb2JqCjQgMCBvYmoKPDwg',
  'L0xlbmd0aCAyNzQgPj4Kc3RyZWFtCnEgNDAwIDAgMCAyMDAgMTAwIDQwMCBjbSAvSSBEbyBRIEJUIDMgVHIgL0YxIDEw',
  'IFRmIDYwIDMwMCBUZCAoU3ludGhldGljIE9DUiB0ZXh0IGxheWVyIGJlaGluZCBhIHNjYW5uZWQgcGFnZSBpbWFnZSwg',
  'bG9uZyBlbm91Z2ggdG8gYmUgaW5kZXhlZCBhcyByZWFkYWJsZSB0ZXh0LikgVGogMCAtMTQgVGQgKEEgc2Vjb25kIGlu',
  'dmVudGVkIGxpbmUga2VlcHMgdGhpcyBmaXh0dXJlIGNsZWFybHkgYWJvdmUgdGhlIHNjYW5uZWQgcGFnZSB0aHJlc2hv',
  'bGQgdXNlZCBoZXJlLikgVGogRVQKZW5kc3RyZWFtCmVuZG9iago1IDAgb2JqCjw8IC9UeXBlIC9YT2JqZWN0IC9TdWJ0',
  'eXBlIC9JbWFnZSAvV2lkdGggMTYwIC9IZWlnaHQgODAgL0NvbG9yU3BhY2UgL0RldmljZVJHQiAvQml0c1BlckNvbXBv',
  'bmVudCA4IC9GaWx0ZXIgL0pQWERlY29kZSAvTGVuZ3RoIDE3MTEgPj4Kc3RyZWFtCgAAAAxqUCAgDQqHCgAAABRmdHlw',
  'anAyIAAAAABqcDIgAAAALWpwMmgAAAAWaWhkcgAAAFAAAACgAAMHBwAAAAAAD2NvbHIBAAAAAAAQAAAGYmpwMmP/T/9R',
  'AC8AAAAAAKAAAABQAAAAAAAAAAAAAACgAAAAUAAAAAAAAAAAAAMHAQEHAQEHAQH/UgAMAAAAAQAFBAQAAf9cABNAQEhI',
  'UEhIUEhIUEhIUEhIUP9kACUAAUNyZWF0ZWQgYnkgT3BlbkpQRUcgdmVyc2lvbiAyLjUuNP+QAAoAAAAABdsAAf+T34CY',
  'CqWdVv1ReAYVi+j8cM5WAYoRP9+AmAqlnVb9UXgGFYvo/HDOVgGKET/fgJgKpZ1W/VF4BhWL6PxwzlYBihE/35iEfaFw',
  '+0JAJRKx/zdgGtt8o5/Dz4okfw44ypKNdMWHFYOuGjwk4vKgvQZw35iEfaFw+0JAJRKx/zdgGtt8o5/Dz4okfw44ypKN',
  'dMWHFYOuGjwk4vKgvQZw35iEfaFw+0JAJRKx/zdgGtt8o5/Dz4okfw44ypKNdMWHFYOuGjwk4vKgvQZwz8Bm/Mlj8BQY',
  'b3xbl9LXryaxdWNIIJfBXF7saEOHNNx/T8BINucCGEcat2pybmIwvvVgOXo6LxL6Wzoak48QHKZj8lcaJ0qp9wpm6bSw',
  'yusuihgZF7Yv8B6Hz8Bm/Mlj8BQYb3xbl9LXryaxdWNIIJfBXF7saEOHNNx/T8BINucCGEcat2pybmIwvvVgOXo6LxL6',
  'Wzoak48QHKZj8lcaJ0qp9wpm6bSwyusuihgZF7Yv8B6Hz8Bm/Mlj8BQYb3xbl9LXryaxdWNIIJfBXF7saEOHNNx/T8BI',
  'NucCGEcat2pybmIwvvVgOXo6LxL6Wzoak48QHKZj8lcaJ0qp9wpm6bSwyusuihgZF7Yv8B6Hx9pXPwL4PqFQHZIgvkuA',
  '69PDU3GXKDz7Qkhb1++YadStDcrlDMWAnhPtrewgBG3eX5pMLSDeEURIfR2q7LhbzF+erHcjYoGpyvRpvlc7saJp/ei3',
  'qgJMtt7aK5klOxougbYHG8rEfE1IqS2f34NX4f7jsQhEIvQTx9pXPwL4PqFQHZIgvkuA69PDU3GXKDz7Qkhb1++YadSt',
  'DcrlDMWAnhPtrewgBG3eX5pMLSDeEURIfR2q7LhbzF+erHcjYoGpyvRpvlc7saJp/ei3qgJMtt7aK5klOxougbYHG8rE',
  'fE1IqS2f34NX4f7jsQhEIvQTx9pXPwL4PqFQHZIgvkuA69PDU3GXKDz7Qkhb1++YadStDcrlDMWAnhPtrewgBG3eX5pM',
  'LSDeEURIfR2q7LhbzF+erHcjYoGpyvRpvlc7saJp/ei3qgJMtt7aK5klOxougbYHG8rEfE1IqS2f34NX4f7jsQhEIvQT',
  'z8CqPtMYPqFQmTdO3npMcbMTYAH12vkSQxTXkagLCuBPWA3oUYb2D6XXHPUu+Cs0IDdELkNMT8jaRVD8FHMtpmSMObbI',
  '34KHJiofm6ySAAAMI3pOwkJf7NSbz6UoPCQG4VUI7yn/KCZhYVsPQzs9ondtSMxNeiqY38/Aqj7TGD6hUJk3Tt56THGz',
  'E2AB9dr5EkMU15GoCwrgT1gN6FGG9g+l1xz1LvgrNCA3RC5DTE/I2kVQ/BRzLaZkjDm2yN+ChyYqH5uskgAADCN6TsJC',
  'X+zUm8+lKDwkBuFVCO8p/ygmYWFbD0M7PaJ3bUjMTXoqmN/PwKo+0xg+oVCZN07eekxxsxNgAfXa+RJDFNeRqAsK4E9Y',
  'DehRhvYPpdcc9S74KzQgN0QuQ0xPyNpFUPwUcy2mZIw5tsjfgocmKh+brJIAAAwjek7CQl/s1JvPpSg8JAbhVQjvKf8o',
  'JmFhWw9DOz2id21IzE16Kpjf5/AL/gG4/aM/tEsP2g/7QYDPF+t9oQ4Rdazwt5LUcmMTmNJ+BHbFs7+5Q6pNFgrZDr0N',
  'hRiRol/ASZzj0j7bkd2/Z2p3JUHeBYxHwOc61AyjGCl/uE3976t3b4IEOBR6b+fwC/4BuP2jP7RLD9oP+0GAzxfrfaEO',
  'EXWs8LeS1HJjE5jSfgR2xbO/uUOqTRYK2Q69DYUYkaJfwEmc49I+25Hdv2dqdyVB3gWMR8DnOtQMoxgpf7hN/e+rd2+C',
  'BDgUem/n8Av+Abj9oz+0Sw/aD/tBgM8X632hDhF1rPC3ktRyYxOY0n4EdsWzv7lDqk0WCtkOvQ2FGJGiX8BJnOPSPtuR',
  '3b9nanclQd4FjEfA5zrUDKMYKX+4Tf3vq3dvggQ4FHpv/9kKZW5kc3RyZWFtCmVuZG9iago2IDAgb2JqCjw8IC9UeXBl',
  'IC9Gb250IC9TdWJ0eXBlIC9UeXBlMSAvQmFzZUZvbnQgL0hlbHZldGljYSA+PgplbmRvYmoKeHJlZgowIDcKMDAwMDAw',
  'MDAwMCA2NTUzNSBmIAowMDAwMDAwMDA5IDAwMDAwIG4gCjAwMDAwMDAwNTggMDAwMDAgbiAKMDAwMDAwMDExNSAwMDAw',
  'MCBuIAowMDAwMDAwMjY1IDAwMDAwIG4gCjAwMDAwMDA1OTAgMDAwMDAgbiAKMDAwMDAwMjQ2OCAwMDAwMCBuIAp0cmFp',
  'bGVyCjw8IC9TaXplIDcgL1Jvb3QgMSAwIFIgPj4Kc3RhcnR4cmVmCjI1MzgKJSVFT0YK'
].join('')

// The same page image with no text at all, so the library flags it as scanned.
const NO_TEXT = [
  'JVBERi0xLjUKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjIgMCBvYmoKPDwg',
  'L1R5cGUgL1BhZ2VzIC9LaWRzIFszIDAgUl0gL0NvdW50IDEgPj4KZW5kb2JqCjMgMCBvYmoKPDwgL1R5cGUgL1BhZ2Ug',
  'L1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCA2MTIgNzkyXSAvQ29udGVudHMgNCAwIFIgL1Jlc291cmNlcyA8PCAv',
  'WE9iamVjdCA8PCAvSSA1IDAgUiA+PiAvRm9udCA8PCAvRjEgNiAwIFIgPj4gPj4gPj4KZW5kb2JqCjQgMCBvYmoKPDwg',
  'L0xlbmd0aCAzMiA+PgpzdHJlYW0KcSA0MDAgMCAwIDIwMCAxMDAgNDAwIGNtIC9JIERvIFEKZW5kc3RyZWFtCmVuZG9i',
  'ago1IDAgb2JqCjw8IC9UeXBlIC9YT2JqZWN0IC9TdWJ0eXBlIC9JbWFnZSAvV2lkdGggMTYwIC9IZWlnaHQgODAgL0Nv',
  'bG9yU3BhY2UgL0RldmljZUdyYXkgL0JpdHNQZXJDb21wb25lbnQgMSAvRmlsdGVyIC9DQ0lUVEZheERlY29kZSAvRGVj',
  'b2RlUGFybXMgPDwgL0sgLTEgL0NvbHVtbnMgMTYwIC9Sb3dzIDgwIC9CbGFja0lzMSBmYWxzZSA+PiAvTGVuZ3RoIDQ0',
  'ID4+CnN0cmVhbQomoZANX////yGja1/////////////////////////////////4////8AEAEAplbmRzdHJlYW0KZW5k',
  'b2JqCjYgMCBvYmoKPDwgL1R5cGUgL0ZvbnQgL1N1YnR5cGUgL1R5cGUxIC9CYXNlRm9udCAvSGVsdmV0aWNhID4+CmVu',
  'ZG9iagp4cmVmCjAgNwowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMDkgMDAwMDAgbiAKMDAwMDAwMDA1OCAwMDAw',
  'MCBuIAowMDAwMDAwMTE1IDAwMDAwIG4gCjAwMDAwMDAyNjUgMDAwMDAgbiAKMDAwMDAwMDM0NyAwMDAwMCBuIAowMDAw',
  'MDAwNjI1IDAwMDAwIG4gCnRyYWlsZXIKPDwgL1NpemUgNyAvUm9vdCAxIDAgUiA+PgpzdGFydHhyZWYKNjk1CiUlRU9G',
  'Cg=='
].join('')

export async function scannedReaderSmoke(win, userData, check) {
  for (const [encoding, base64] of [
    ['CCITT', CCITT],
    ['JPEG 2000', JPX],
    ['textless CCITT', NO_TEXT]
  ]) {
    const title = `e2e-scan-${encoding.replace(/\W/g, '').toLowerCase()}`
    const file = path.join(userData, `${title}.pdf`)
    writeFileSync(file, Buffer.from(base64, 'base64'))
    const added = await win.evaluate(
      (p) => window.jarvis.api({ method: 'POST', path: '/library/documents', body: { path: p } }),
      file
    )
    if (added.status !== 200) throw Error(`Scan fixture import: ${JSON.stringify(added)}`)
    const nav = win.getByRole('navigation', { name: 'Main' })
    await nav.getByRole('link', { name: 'Today', exact: true }).click()
    await nav.getByRole('link', { name: 'Study', exact: true }).click()
    await win.getByRole('button', { name: `Open ${title}`, exact: true }).click()
    await win.getByRole('region', { name: 'PDF page viewer' }).waitFor()
    // The rectangle covers about 8% of the page. A missing decoder leaves the page plain white.
    const drawn = await win
      .waitForFunction(
        () => {
          const c = document.querySelector('[data-testid="page-stage"] canvas')
          if (!c?.width) return false
          const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height)
          let dark = 0
          for (let i = 0; i < data.length; i += 4)
            if (data[i + 3] === 255 && data[i] + data[i + 1] + data[i + 2] < 120) dark++
          const share = dark / (data.length / 4)
          return share > 0.06 && share < 0.11
        },
        null,
        { timeout: 8000 }
      )
      .then(() => true)
      .catch(() => false)
    check(`Study reader draws a ${encoding} scanned page`, drawn)
    if (base64 !== NO_TEXT) continue
    const panel = win.getByRole('complementary', { name: 'Bookmarks' })
    const told = await panel
      .getByText(/^Reading only\./)
      .waitFor({ timeout: 8000 })
      .then(() => true)
      .catch(() => false)
    const active = await win.evaluate(() =>
      window.jarvis.api({ method: 'GET', path: '/sessions/active' })
    )
    check(
      'textless scanned book opens for reading only, with no way to start a session',
      added.body.scanned === true &&
        told &&
        (await panel.getByRole('button', { name: /Set start bookmark/ }).count()) === 0 &&
        active.status === 200 &&
        active.body === null
    )
  }
}
