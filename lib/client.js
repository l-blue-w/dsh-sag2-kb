/**
 * dsh-sag2-manager — browser half.
 *
 * Two UI pieces:
 *   - a settings section "SAG2 知识库": libraries, statistics, documents, creating
 *     and deleting libraries, drag-and-drop / file-picker import and document deletion;
 *   - a compact knowledge-scope button for the composer tool row
 *     ('conversation.input.left') that picks the libraries the current conversation searches.
 *
 * All data is read from / posted to the host routes /sag2-manager/*.
 */
window.__ModuleLoader__.load({
  id: 'dsh-sag2-manager',
  factory: (require) => {
    const module = { exports: {} }
    const React = require('react')
    const h = React.createElement

    const STYLES = [
      '.kb{display:flex;flex-direction:column;gap:16px;color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px}',
      '.kb-head{display:flex;align-items:flex-start;gap:12px}',
      '.kb-head-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}',
      '.kb-title{margin:0;font-size:15px;line-height:22px;font-weight:600}',
      '.kb-sub{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}',
      '.kb-ghost{display:inline-flex;align-items:center;gap:6px;flex:none;height:28px;padding:0 10px;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer}',
      '.kb-ghost:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
      '.kb-ghost:disabled{opacity:.5;cursor:default}',
      '.kb-ghost svg{width:14px;height:14px}',
      '.kb-ghost[data-spin] svg{animation:kb-turn .9s linear infinite}',
      '.kb-tiles{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}',
      '.kb-tile{display:flex;flex-direction:column;gap:1px;padding:10px 12px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-2)}',
      '.kb-tile-num{font-size:20px;line-height:26px;font-weight:600;font-variant-numeric:tabular-nums}',
      '.kb-tile-cap{font-size:11.5px;line-height:16px;color:var(--dsw-alias-label-tertiary)}',
      '.kb-block{display:flex;flex-direction:column;gap:8px}',
      '.kb-label{margin:0;font-size:12px;line-height:18px;font-weight:600;letter-spacing:.02em;color:var(--dsw-alias-label-secondary)}',
      '.kb-note{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}',
      '.kb-note[data-tone="bad"]{color:var(--dsw-alias-state-error-primary)}',
      '.kb-note[data-tone="ok"]{color:var(--dsw-alias-state-success-primary)}',
      '.kb-chips{display:flex;flex-wrap:wrap;gap:6px}',
      '.kb-chip{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 12px;border:.5px solid var(--dsw-alias-border-l3);border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;cursor:pointer;transition:background .15s,color .15s,border-color .15s}',
      '.kb-chip:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.kb-chip[data-selected]{border-color:transparent;background:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-label-primary-foreground)}',
      '.kb-chip-count{font-size:11px;opacity:.65;font-variant-numeric:tabular-nums}',
      '.kb-new{display:flex;flex-wrap:wrap;align-items:center;gap:8px}',
      '.kb-input{flex:1;min-width:150px;box-sizing:border-box;height:32px;padding:0 10px;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px}',
      '.kb-input::placeholder{color:var(--dsw-alias-label-tertiary)}',
      '.kb-input:focus{outline:none;border-color:var(--dsw-alias-state-business-primary)}',
      '.kb-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:32px;padding:0 14px;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;cursor:pointer;transition:background .15s,opacity .15s}',
      '.kb-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}',
      '.kb-btn:disabled{opacity:.5;cursor:default}',
      '.kb-btn[data-kind="danger"]{border-color:transparent;background:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-label-primary-foreground)}',
      '.kb-btn[data-kind="quiet"]{background:transparent;color:var(--dsw-alias-state-error-primary)}',
      '.kb-confirm{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:8px 12px;border:.5px solid var(--dsw-alias-state-error-primary);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-2);font-size:12.5px}',
      '.kb-confirm-text{flex:1;min-width:160px;overflow-wrap:anywhere}',
      '.kb-confirm-sub{display:block;font-size:11.5px;color:var(--dsw-alias-label-tertiary)}',
      '.kb-drop{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:5px;min-height:130px;padding:18px 16px;border:1.5px dashed var(--dsw-alias-border-l3);border-radius:14px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);text-align:center;cursor:pointer;transition:border-color .2s,background .2s}',
      '.kb-drop:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.kb-drop:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}',
      '.kb-drop[data-over]{border-color:var(--dsw-alias-state-business-primary);background:var(--dsw-alias-interactive-bg-hover)}',
      '.kb-drop[data-busy]{border-color:var(--dsw-alias-state-business-primary)}',
      '.kb-drop-ring{display:flex;align-items:center;justify-content:center;width:42px;height:42px;margin-bottom:2px;border-radius:50%;border:.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-secondary)}',
      '.kb-drop[data-over] .kb-drop-ring{color:var(--dsw-alias-state-business-primary);border-color:var(--dsw-alias-state-business-primary)}',
      '.kb-drop-ring svg{width:20px;height:20px}',
      '.kb-drop-title{font-size:13px;font-weight:600}',
      '.kb-drop-target{font-size:12px;color:var(--dsw-alias-label-secondary)}',
      '.kb-drop-target b{font-weight:600;color:var(--dsw-alias-label-primary)}',
      '.kb-drop-formats{font-size:11.5px;color:var(--dsw-alias-label-tertiary)}',
      '.kb-hidden{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}',
      '.kb-list{display:flex;flex-direction:column;gap:4px;margin:0;padding:0;list-style:none}',
      '.kb-task,.kb-doc{display:flex;align-items:center;gap:10px;padding:7px 12px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-2)}',
      '.kb-task-icon{display:inline-flex;flex:none;align-items:center;justify-content:center;width:20px;height:20px;border-radius:50%;box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l3);color:var(--dsw-alias-label-secondary)}',
      '.kb-task-icon svg{width:12px;height:12px}',
      '.kb-task-icon[data-state="sending"] svg{animation:kb-turn .9s linear infinite}',
      '.kb-task-icon[data-state="done"]{box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-success-primary) 18%,transparent);background:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-label-primary-foreground)}',
      '.kb-task-icon[data-state="failed"]{color:var(--dsw-alias-state-error-primary);box-shadow:inset 0 0 0 1px var(--dsw-alias-state-error-primary)}',
      '.kb-task-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}',
      '.kb-task-name{font-size:12.5px;overflow-wrap:anywhere}',
      '.kb-task-detail{font-size:11.5px;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}',
      '.kb-meter{height:3px;border-radius:2px;background:var(--dsw-alias-border-l3);overflow:hidden}',
      '.kb-meter-fill{height:100%;border-radius:2px;background:var(--dsw-alias-state-business-primary);transition:width .18s ease-out}',
      '.kb-pill{flex:none;max-width:50%;display:inline-flex;align-items:center;height:20px;padding:0 8px;border-radius:999px;background:var(--dsw-alias-bg-layer-3);box-shadow:inset 0 0 0 .5px var(--dsw-alias-border-l3);font-size:11px;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.kb-pill[data-tone="ok"]{color:var(--dsw-alias-state-success-primary);box-shadow:inset 0 0 0 .5px var(--dsw-alias-state-success-primary)}',
      '.kb-pill[data-tone="bad"]{color:var(--dsw-alias-state-error-primary);box-shadow:inset 0 0 0 .5px var(--dsw-alias-state-error-primary)}',
      '.kb-doc svg{width:16px;height:16px;flex:none;color:var(--dsw-alias-label-tertiary)}',
      '.kb-doc-title{flex:1;min-width:0;overflow-wrap:anywhere;font-size:12.5px}',
      '.kb-doc-tag{flex:none;max-width:40%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;padding:0 8px;height:20px;line-height:20px;border-radius:999px;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-secondary)}',
      '.kb-doc-chunks{flex:none;font-size:11.5px;color:var(--dsw-alias-label-tertiary);white-space:nowrap;font-variant-numeric:tabular-nums}',
      '.kb-icon-btn{flex:none;display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:none;border-radius:var(--dsw-radius-md);background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer}',
      '.kb-icon-btn:hover:not(:disabled){color:var(--dsw-alias-state-error-primary)}',
      '.kb-icon-btn:disabled{opacity:.5;cursor:default}',
      '.kb-empty{padding:16px 12px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-tertiary);font-size:12px;text-align:center}',
      '.kb-dbpath{margin:0;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}',
      '.kb-scope{display:inline-flex;align-items:center;gap:5px;height:28px;min-width:28px;padding:0 7px;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;cursor:pointer;white-space:nowrap}',
      '.kb-scope:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}',
      '.kb-scope:disabled{opacity:.55;cursor:default}',
      '.kb-scope[data-state="empty"]{color:var(--dsw-alias-state-error-primary)}',
      '.kb-scope svg{width:17px;height:17px}',
      '.kb-scope-num{min-width:16px;border-radius:999px;background:var(--dsw-alias-bg-layer-1);padding:0 5px;font-size:11px;line-height:16px;text-align:center;font-variant-numeric:tabular-nums}',
      '.kb-mask{position:fixed;inset:0;z-index:9999;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,.28)}',
      '.kb-pop{display:flex;flex-direction:column;gap:10px;width:min(520px,calc(100vw - 32px));max-height:min(70vh,560px);margin-bottom:96px;padding:14px;overflow:auto;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);box-shadow:0 12px 40px rgba(0,0,0,.28)}',
      '.kb-pop-title{margin:0;font-size:13.5px;font-weight:600}',
      '.kb-pop-footer{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:8px;border-top:.5px solid var(--dsw-alias-border-l3);padding-top:10px}',
      '.kb-scope-list{display:flex;flex-direction:column;gap:2px;margin:0;padding:0;list-style:none}',
      '.kb-scope-row{display:flex;align-items:center;gap:10px;padding:8px 12px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-2)}',
      '.kb-scope-row input{width:16px;height:16px;margin:0;flex:none;accent-color:var(--dsw-alias-brand-primary)}',
      '.kb-scope-name{flex:1;min-width:0;font-size:12.5px;cursor:pointer;overflow-wrap:anywhere}',
      '.kb-scope-meta{flex:none;font-size:11.5px;color:var(--dsw-alias-label-tertiary);white-space:nowrap}',
      '@keyframes kb-turn{to{transform:rotate(360deg)}}',
      '@media (prefers-reduced-motion: reduce){.kb-ghost svg,.kb-task-icon svg{animation:none!important}}',
    ].join('\n')

    const ICON_PATHS = {
      refresh: 'M12.5 6.2A4.8 4.8 0 1 0 13 9.4M12.8 3.2v3.2H9.6',
      upload: 'M8 12V4m0 0L5 7m3-3 3 3M3.5 13.5h9',
      doc: 'M4.5 2.5h4.6l2.4 2.4v8.6H4.5zM9.1 2.5v2.4h2.4',
      check: 'm4 8.4 2.5 2.4 5.5-5.6',
      warn: 'M8 3.2l5.4 9.3H2.6zM8 6.8v2.6M8 11v.3',
      trash: 'M3 4.5h10M6.5 4.5V3h3v1.5M5 4.5l.5 8.5h5l.5-8.5M7 7v3.5M9 7v3.5',
      book: 'M8 4.2C7 3.3 5.7 2.8 4 2.8H2.8v9.4H4c1.7 0 3 .5 4 1.3 1-.8 2.3-1.3 4-1.3h1.2V2.8H12c-1.7 0-3 .5-4 1.4zM8 4.2v9.3',
    }

    function icon(name) {
      return h('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true', focusable: 'false' },
        h('path', { d: ICON_PATHS[name], fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    async function fetchJson(url) {
      const response = await fetch(url, { headers: { accept: 'application/json' } })
      let body = null
      try { body = await response.json() } catch { body = null }
      if (!response.ok || !body || body.ok !== true) {
        throw new Error(String((body && body.error) || ('请求失败（HTTP ' + response.status + '）')))
      }
      return body
    }

    async function postJson(url, payload) {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(payload),
      })
      let body = null
      try { body = await response.json() } catch { body = null }
      if (!response.ok || !body || body.ok !== true) {
        throw new Error(String((body && body.error) || ('请求失败（HTTP ' + response.status + '）')))
      }
      return body
    }

    function sendFile(file, library, onProgress) {
      onProgress(0)
      return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest()
        xhr.open('POST', '/sag2-manager/import?library=' + encodeURIComponent(library) + '&name=' + encodeURIComponent(file.name))
        xhr.setRequestHeader('content-type', 'application/octet-stream')
        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total)
        }
        xhr.onload = () => {
          let data = null
          try { data = JSON.parse(xhr.responseText) } catch { data = null }
          if (xhr.status >= 200 && xhr.status < 300 && data && data.ok === true) resolve(data)
          else reject(new Error(String((data && data.error) || ('导入失败（HTTP ' + xhr.status + '）'))))
        }
        xhr.onerror = () => reject(new Error('无法连接到 DSH 服务'))
        xhr.send(file)
      })
    }

    // ------------------------------------------------------------------
    // Settings section
    // ------------------------------------------------------------------

    function ManagerSection() {
      const [data, setData] = React.useState({ phase: 'loading', libraries: [], documents: [], dbPath: '', error: '' })
      const [current, setCurrent] = React.useState('')
      const [dragOver, setDragOver] = React.useState(false)
      const [uploads, setUploads] = React.useState([])
      const [notice, setNotice] = React.useState(null)
      const [confirmBox, setConfirmBox] = React.useState(null)
      const [working, setWorking] = React.useState(false)
      const [deleteError, setDeleteError] = React.useState('')
      const [newNameError, setNewNameError] = React.useState('')
      const [creating, setCreating] = React.useState(false)
      const fileInput = React.useRef(null)
      const nameInput = React.useRef(null)
      const dragCounter = React.useRef(0)

      const reload = React.useCallback(async () => {
        setData((old) => ({ ...old, phase: old.phase === 'ready' ? 'refreshing' : 'loading', error: '' }))
        try {
          const state = await fetchJson('/sag2-manager/state')
          setData({
            phase: 'ready',
            libraries: Array.isArray(state.libraries) ? state.libraries : [],
            documents: Array.isArray(state.documents) ? state.documents : [],
            dbPath: String(state.dbPath || ''),
            error: '',
          })
        } catch (error) {
          setData({ phase: 'error', libraries: [], documents: [], dbPath: '', error: String((error && error.message) || error) })
        }
      }, [])

      React.useEffect(() => { void reload() }, [reload])

      const target = current || 'default'
      const documentCount = data.libraries.reduce((sum, lib) => sum + Number(lib.documents || 0), 0)
      const chunkCount = data.libraries.reduce((sum, lib) => sum + Number(lib.chunks || 0), 0)
      const visibleDocuments = current === '' ? data.documents : data.documents.filter((doc) => doc.library === current)

      const patchUpload = (key, change) => {
        setUploads((previous) => previous.map((row) => (row.key === key ? { ...row, ...change } : row)))
      }

      const startUpload = React.useCallback(async (fileList, library) => {
        const files = Array.from(fileList || [])
        if (files.length === 0) return
        const batch = files.map((file, index) => ({
          key: Date.now() + '-' + index + '-' + file.name,
          name: file.name,
          size: file.size,
          percent: 0,
          state: 'sending',
          detail: '',
        }))
        setUploads((previous) => [...batch, ...previous].slice(0, 40))
        setNotice(null)
        let finished = 0
        let replaced = 0
        for (let index = 0; index < files.length; index += 1) {
          const row = batch[index]
          try {
            const result = await sendFile(files[index], library, (ratio) => patchUpload(row.key, { percent: Math.round(ratio * 100) }))
            finished += 1
            if (result.replaced === true) replaced += 1
            const detail = String(Number(result.chunks) || 0) + ' 块'
              + (result.converter ? ' · ' + result.converter : '')
              + (result.replaced === true ? ' · 已替换同名旧文档' : '')
            patchUpload(row.key, { state: 'done', percent: 100, detail })
          } catch (error) {
            patchUpload(row.key, { state: 'failed', detail: String((error && error.message) || error) })
          }
        }
        setNotice({
          tone: finished > 0 ? 'ok' : 'bad',
          text: '已导入 ' + finished + ' / ' + files.length + ' 个文件到「' + library + '」'
            + (replaced > 0 ? '，其中 ' + replaced + ' 个替换了同名旧文档' : ''),
        })
        await reload()
      }, [reload])

      const pickFiles = () => { if (fileInput.current) fileInput.current.click() }

      const onFilesPicked = (event) => {
        const list = event.target.files
        if (list && list.length > 0) void startUpload(list, target)
        event.target.value = ''
      }

      const onDragEnter = (event) => { event.preventDefault(); dragCounter.current += 1; setDragOver(true) }
      const onDragLeave = (event) => {
        event.preventDefault()
        dragCounter.current = Math.max(0, dragCounter.current - 1)
        if (dragCounter.current === 0) setDragOver(false)
      }
      const onDragOver = (event) => { event.preventDefault() }
      const onDrop = (event) => {
        event.preventDefault()
        dragCounter.current = 0
        setDragOver(false)
        const list = event.dataTransfer && event.dataTransfer.files
        if (list && list.length > 0) void startUpload(list, target)
      }

      const createLibrary = async () => {
        if (creating) return
        const input = nameInput.current
        const name = input ? String(input.value || '').trim() : ''
        if (name === '') { setNewNameError('请输入分区名'); return }
        if (/[\\/]/.test(name)) { setNewNameError('分区名不能包含 / 或 \\'); return }
        if (name.length > 80) { setNewNameError('分区名不能超过 80 个字符'); return }
        setCreating(true)
        setNewNameError('')
        try {
          const result = await postJson('/sag2-manager/libraries', { name })
          if (input) input.value = ''
          setCurrent(name)
          setNotice({ tone: 'ok', text: (result.created === false ? '已选中分区「' : '已新建分区「') + name + '」，把文件拖进来即可入库' })
          await reload()
        } catch (error) {
          setNewNameError(String((error && error.message) || error))
        } finally {
          setCreating(false)
        }
      }

      const askDeleteDoc = (doc) => {
        setDeleteError('')
        setConfirmBox({ kind: 'document', library: String(doc.library), sourceId: String(doc.sourceId || ''), title: String(doc.title || '（无标题）') })
      }

      const askDeleteLibrary = () => {
        if (current === '') return
        const row = data.libraries.find((lib) => lib.name === current)
        setDeleteError('')
        setConfirmBox({ kind: 'library', library: current, count: row ? Number(row.documents || 0) : 0 })
      }

      const cancelConfirm = () => {
        if (working) return
        setConfirmBox(null)
        setDeleteError('')
      }

      const runConfirm = async () => {
        if (confirmBox === null || working) return
        setWorking(true)
        setDeleteError('')
        setNotice(null)
        try {
          if (confirmBox.kind === 'document') {
            await postJson('/sag2-manager/documents/delete', { library: confirmBox.library, sourceId: confirmBox.sourceId })
            setNotice({ tone: 'ok', text: '已删除文档《' + confirmBox.title + '》' })
          } else {
            const result = await postJson('/sag2-manager/libraries/delete', { name: confirmBox.library })
            setNotice({ tone: 'ok', text: '已删除分区「' + confirmBox.library + '」' + (Number(result.deleted) > 0 ? '（' + String(result.deleted) + ' 篇文档）' : '') })
            if (current === confirmBox.library) setCurrent('')
          }
          setConfirmBox(null)
          await reload()
        } catch (error) {
          setDeleteError(String((error && error.message) || error))
        } finally {
          setWorking(false)
        }
      }

      const chip = (name, documents, chunks, selected) => h('button', {
        key: name === '' ? '__all__' : name,
        type: 'button',
        className: 'kb-chip',
        'data-library': name === '' ? '*' : name,
        'data-selected': selected ? 'true' : undefined,
        'aria-pressed': selected ? 'true' : 'false',
        onClick: () => setCurrent(name),
      },
        h('span', null, name === '' ? '全部' : name),
        h('span', { className: 'kb-chip-count' }, String(documents) + ' · ' + String(chunks)))

      const chipRow = h('div', { className: 'kb-chips' },
        chip('', documentCount, chunkCount, current === ''),
        ...data.libraries.map((lib) => chip(String(lib.name), Number(lib.documents || 0), Number(lib.chunks || 0), current === lib.name)))

      const confirmArea = confirmBox === null ? null : h('div', { className: 'kb-confirm' },
        h('span', { className: 'kb-confirm-text' },
          confirmBox.kind === 'library'
            ? '删除分区「' + confirmBox.library + '」' + (confirmBox.count > 0 ? '及其中 ' + String(confirmBox.count) + ' 篇文档' : '') + '？'
            : '删除文档《' + confirmBox.title + '》？',
          h('span', { className: 'kb-confirm-sub' }, '此操作立即生效，无法恢复。')),
        h('button', { type: 'button', className: 'kb-btn', 'data-kind': 'danger', disabled: working, onClick: () => { void runConfirm() } }, working ? '删除中…' : '确认删除'),
        h('button', { type: 'button', className: 'kb-btn', disabled: working, onClick: cancelConfirm }, '取消'))

      const taskRows = uploads.map((row) => h('li', { className: 'kb-task', key: row.key, 'data-state': row.state },
        h('span', { className: 'kb-task-icon', 'data-state': row.state, 'aria-hidden': 'true' },
          icon(row.state === 'sending' ? 'refresh' : row.state === 'done' ? 'check' : 'warn')),
        h('div', { className: 'kb-task-main' },
          h('span', { className: 'kb-task-name' }, row.name),
          row.state === 'sending' ? h('div', { className: 'kb-meter', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': row.percent },
            h('div', { className: 'kb-meter-fill', style: { width: row.percent + '%' } })) : null,
          row.state === 'failed' ? h('span', { className: 'kb-task-detail' }, row.detail) : null),
        h('span', { className: 'kb-pill', 'data-tone': row.state === 'done' ? 'ok' : row.state === 'failed' ? 'bad' : undefined, title: row.detail || undefined },
          row.state === 'sending' ? row.percent + '%' : row.state === 'done' ? row.detail : '失败')))

      const docRows = visibleDocuments.map((doc) => h('li', { className: 'kb-doc', key: doc.sourceId || (doc.library + '/' + doc.title) },
        icon('doc'),
        h('span', { className: 'kb-doc-title' }, doc.title || '（无标题）'),
        h('span', { className: 'kb-doc-tag' }, String(doc.library)),
        h('span', { className: 'kb-doc-chunks' }, String(Number(doc.chunks) || 0) + ' 块'),
        h('button', {
          type: 'button',
          className: 'kb-icon-btn',
          'aria-label': '删除文档 ' + String(doc.title || '（无标题）'),
          title: '删除文档',
          disabled: working,
          onClick: () => askDeleteDoc(doc),
        }, icon('trash'))))

      return h('div', { className: 'kb', 'data-sag2-manager': true },
        h('div', { className: 'kb-head' },
          h('div', { className: 'kb-head-main' },
            h('h3', { className: 'kb-title' }, 'SAG2 知识库'),
            h('p', { className: 'kb-sub' }, '本地索引 · SQLite FTS5/BM25 · Qwen3 重排模型')),
          h('button', {
            type: 'button',
            className: 'kb-ghost',
            'data-spin': data.phase === 'refreshing' ? 'true' : undefined,
            disabled: data.phase === 'loading' || data.phase === 'refreshing',
            onClick: () => { void reload() },
          }, icon('refresh'), data.phase === 'refreshing' ? '刷新中' : '刷新')),

        h('div', { className: 'kb-tiles' },
          h('div', { className: 'kb-tile' }, h('span', { className: 'kb-tile-num' }, String(data.libraries.length)), h('span', { className: 'kb-tile-cap' }, '分区')),
          h('div', { className: 'kb-tile' }, h('span', { className: 'kb-tile-num' }, String(documentCount)), h('span', { className: 'kb-tile-cap' }, '文档')),
          h('div', { className: 'kb-tile' }, h('span', { className: 'kb-tile-num' }, String(chunkCount)), h('span', { className: 'kb-tile-cap' }, '分块'))),

        data.phase === 'error' ? h('p', { className: 'kb-note', 'data-tone': 'bad', role: 'alert' }, '读取失败：' + data.error) : null,
        data.phase === 'loading' ? h('p', { className: 'kb-note' }, '正在读取索引…') : null,

        h('div', { className: 'kb-block' },
          h('p', { className: 'kb-label' }, '分区'),
          chipRow,
          h('div', { className: 'kb-new' },
            h('input', {
              ref: nameInput,
              className: 'kb-input',
              type: 'text',
              name: 'sag2-new-library',
              placeholder: '新分区名称（回车确定）',
              'aria-label': '新分区名称',
              autoComplete: 'off',
              spellCheck: false,
              defaultValue: '',
              onInput: () => { if (newNameError !== '') setNewNameError('') },
              onKeyDown: (event) => {
                if (event.key !== 'Enter') return
                const composing = event.isComposing || event.keyCode === 229 || (event.nativeEvent && event.nativeEvent.isComposing)
                if (composing) return
                event.preventDefault()
                void createLibrary()
              },
            }),
            h('button', { type: 'button', className: 'kb-btn', disabled: creating, onClick: () => { void createLibrary() } }, creating ? '新建中…' : '新建分区')),
          newNameError !== '' ? h('p', { className: 'kb-note', 'data-tone': 'bad', role: 'alert' }, newNameError) : null,
          h('p', { className: 'kb-note' }, '分区名会保存在 data/libraries.json；即使还没有文档，刷新页面或重启后也会保留。'),
          current !== ''
            ? h('div', { className: 'kb-new' },
                h('button', { type: 'button', className: 'kb-btn', 'data-kind': 'quiet', disabled: working || confirmBox !== null, onClick: askDeleteLibrary }, icon('trash'), '删除分区「' + current + '」'),
                h('span', { className: 'kb-note' }, '只删除这个分区，其他分区不受影响。'))
            : null,
          confirmBox !== null && confirmBox.kind === 'library' ? confirmArea : null),

        h('div', {
          className: 'kb-drop',
          'data-over': dragOver ? 'true' : undefined,
          'data-busy': uploads.some((row) => row.state === 'sending') ? 'true' : undefined,
          role: 'button',
          tabIndex: 0,
          'aria-label': '把文件拖到这里，或点击选择文件',
          onClick: pickFiles,
          onKeyDown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); pickFiles() } },
          onDragEnter, onDragOver, onDragLeave, onDrop,
        },
          h('span', { className: 'kb-drop-ring', 'aria-hidden': 'true' }, icon('upload')),
          h('span', { className: 'kb-drop-title' }, dragOver ? '松手即可导入' : '把文件拖到这里，或点击选择文件'),
          h('span', { className: 'kb-drop-target' }, '导入到：', h('b', null, target)),
          h('span', { className: 'kb-drop-formats' }, '.md .markdown .txt .rst .pdf .docx .xlsx .xls .pptx .csv')),

        h('input', {
          ref: fileInput,
          className: 'kb-hidden',
          type: 'file',
          multiple: true,
          tabIndex: -1,
          accept: '.md,.markdown,.txt,.rst,.pdf,.docx,.xlsx,.xls,.pptx,.csv',
          onChange: onFilesPicked,
        }),

        notice !== null ? h('p', { className: 'kb-note', 'data-tone': notice.tone === 'bad' ? 'bad' : 'ok' }, notice.text) : null,

        uploads.length > 0 ? h('ul', { className: 'kb-list' }, taskRows) : null,

        h('div', { className: 'kb-block' },
          h('p', { className: 'kb-label' }, '文档 · ' + (current === '' ? '全部' : current) + '（' + String(visibleDocuments.length) + '）'),
          confirmBox !== null && confirmBox.kind === 'document' ? confirmArea : null,
          deleteError !== '' ? h('p', { className: 'kb-note', 'data-tone': 'bad', role: 'alert' }, '删除失败：' + deleteError) : null,
          visibleDocuments.length === 0
            ? h('div', { className: 'kb-empty' }, current === '' ? '还没有文档' : '这个分区还没有文档', '；把文件拖到上面的框里即可入库。')
            : h('ul', { className: 'kb-list' }, docRows)),

        h('p', { className: 'kb-dbpath' }, '索引文件：' + (data.dbPath || '（尚未创建）')))
    }

    // ------------------------------------------------------------------
    // Composer knowledge-scope picker
    // ------------------------------------------------------------------

    function KnowledgeScopeButton(props) {
      const sessionId = props && typeof props.sessionId === 'string' ? props.sessionId : ''
      const locked = !!(props && props.locked === true)
      const [opened, setOpened] = React.useState(false)
      const [data, setData] = React.useState({ phase: 'idle', libraries: [], selected: [], inherited: true, error: '' })
      const [saving, setSaving] = React.useState(false)
      const [saveError, setSaveError] = React.useState('')

      const refresh = React.useCallback(async () => {
        if (!sessionId) return
        setData((old) => ({ ...old, phase: 'loading', error: '' }))
        try {
          const result = await fetchJson('/sag2-manager/session?sessionId=' + encodeURIComponent(sessionId))
          setData({
            phase: 'ready',
            libraries: Array.isArray(result.libraries) ? result.libraries : [],
            selected: Array.isArray(result.selected) ? result.selected : [],
            inherited: result.inherited !== false,
            error: '',
          })
        } catch (error) {
          setData({ phase: 'error', libraries: [], selected: [], inherited: true, error: String((error && error.message) || error) })
        }
      }, [sessionId])

      React.useEffect(() => { void refresh() }, [refresh])

      React.useEffect(() => {
        if (!opened) return undefined
        const onKey = (event) => { if (event && event.key === 'Escape') setOpened(false) }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [opened])

      const save = async (next) => {
        if (saving) return
        setSaving(true)
        setSaveError('')
        try {
          const result = await postJson('/sag2-manager/session', { sessionId, libraries: next })
          setData((old) => ({
            ...old,
            phase: 'ready',
            selected: Array.isArray(result.selected) ? result.selected : next,
            inherited: false,
          }))
        } catch (error) {
          setSaveError(String((error && error.message) || error))
        } finally {
          setSaving(false)
        }
      }

      const toggle = (name) => {
        const next = data.selected.includes(name)
          ? data.selected.filter((item) => item !== name)
          : data.selected.concat([name])
        void save(next)
      }

      const count = data.selected.length
      const trigger = h('button', {
        type: 'button',
        className: 'kb-scope',
        'data-state': data.phase === 'ready' && count === 0 ? 'empty' : 'some',
        'data-sag2-session-trigger': sessionId,
        'aria-label': '知识库：本会话检索的分区',
        'aria-haspopup': 'dialog',
        'aria-expanded': opened,
        title: '本会话检索哪些 SAG2 分区',
        disabled: !sessionId || locked,
        onClick: () => {
          const next = !opened
          setOpened(next)
          if (next) void refresh()
        },
      },
        icon('book'),
        data.phase === 'ready' && count > 0 ? h('span', { className: 'kb-scope-num' }, String(count)) : null)

      if (!opened) return trigger

      let status = null
      let tone = ''
      if (data.phase === 'loading' || data.phase === 'idle') status = '正在读取分区…'
      else if (data.phase === 'error') { status = '读取失败：' + data.error; tone = 'bad' }
      else if (saveError !== '') { status = '保存失败：' + saveError; tone = 'bad' }
      else if (data.inherited) status = '没有单独设置，默认检索全部分区'
      else if (count === 0) { status = '本会话不检索任何分区'; tone = 'bad' }
      else status = '仅对本会话生效，改动已立即保存'

      const rows = data.libraries.map((lib) => {
        const name = String(lib.name)
        const id = 'kb-scope-' + name
        return h('li', { className: 'kb-scope-row', key: name },
          h('input', {
            id,
            type: 'checkbox',
            checked: data.selected.includes(name),
            disabled: saving,
            onChange: () => toggle(name),
          }),
          h('label', { className: 'kb-scope-name', htmlFor: id }, name),
          h('span', { className: 'kb-scope-meta' }, String(Number(lib.documents || 0)) + ' 篇'))
      })

      const panel = h('div', { className: 'kb-mask', onClick: () => setOpened(false) },
        h('div', {
          className: 'kb-pop',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': '本会话检索的分区',
          onClick: (event) => event.stopPropagation(),
        },
          h('p', { className: 'kb-pop-title' }, '本会话检索的分区'),
          h('p', { className: 'kb-note' }, '勾选当前对话要检索的分区；不勾任何一项时，这个对话不会检索知识库。'),
          status !== null ? h('p', { className: 'kb-note', 'data-tone': tone || undefined }, status) : null,
          data.libraries.length === 0 && data.phase === 'ready'
            ? h('p', { className: 'kb-note' }, '还没有分区')
            : h('ul', { className: 'kb-scope-list' }, rows),
          h('div', { className: 'kb-pop-footer' },
            h('button', { type: 'button', className: 'kb-btn', disabled: saving, onClick: () => { void save(data.libraries.map((lib) => String(lib.name))) } }, '全选'),
            h('button', { type: 'button', className: 'kb-btn', disabled: saving, onClick: () => { void save([]) } }, '全不选'),
            h('button', { type: 'button', className: 'kb-btn', disabled: saving, onClick: () => setOpened(false) }, '关闭'))))

      let portal = null
      try { portal = require('react-dom').createPortal(panel, document.body) } catch { portal = null }
      return h(React.Fragment, null, trigger, portal)
    }

    // ------------------------------------------------------------------
    // Plugin entry
    // ------------------------------------------------------------------

    const inject = ['slots']

    function apply(ctx) {
      ctx.effect(() => {
        const element = document.createElement('style')
        element.setAttribute('data-plugin', 'dsh-sag2-manager')
        element.textContent = STYLES
        document.head.append(element)
        return () => { element.remove() }
      }, 'sag2-manager: styles')

      ctx.effect(
        () => ctx.slots.inject('settings.section', () => ctx.slots.register(
          { name: 'settings.section', id: 'sag2-manager', order: 60, label: () => 'SAG2 知识库' },
          ManagerSection,
        )),
        'sag2-manager: settings section',
      )

      ctx.effect(
        () => ctx.slots.inject('conversation.input.left', () => ctx.slots.register(
          { name: 'conversation.input.left', id: 'sag2-session-knowledge', order: 40 },
          KnowledgeScopeButton,
        )),
        'sag2-manager: conversation knowledge scope',
      )
    }

    module.exports.apply = apply
    module.exports.inject = inject
    return module.exports
  },
})
