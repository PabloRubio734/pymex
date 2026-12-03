import { useState } from 'react'
import { useStore } from '@/app/session'
import { useToast } from '@/app/toast'
import { PageHeader } from '@/components/PageHeader'
import { EmptyState, ErrorState, Field, IconButton, LoadingBlock, PrimaryButton, Sheet, TextInput } from '@/components/ui'
import { Icon } from '@/components/ui/Icon'
import { CATEGORIES, categoryOf } from '@/lib/catalog'
import { friendlyError } from '@/lib/errors'
import { useAsync } from '@/lib/useAsync'
import type { Supplier } from '@/data/types'

export default function Suppliers() {
  const { api, store } = useStore()
  const toast = useToast()
  const list = useAsync(() => api.suppliers(store.id), [store.id])
  const [editing, setEditing] = useState<Partial<Supplier> | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmDel, setConfirmDel] = useState(false)

  const save = async () => {
    if (!editing) return
    setBusy(true)
    try {
      await api.saveSupplier(store.id, { id: editing.id, nombre: (editing.nombre ?? '').trim(), whatsapp: editing.whatsapp ?? '', categorias: editing.categorias ?? [] })
      toast('Proveedor guardado')
      setEditing(null)
      await list.reload()
    } catch (e) {
      toast(friendlyError(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  const remove = async () => {
    if (!editing?.id) return
    setBusy(true)
    try {
      await api.deleteSupplier(store.id, editing.id)
      toast('Proveedor eliminado')
      setEditing(null)
      await list.reload()
    } catch (e) {
      toast(friendlyError(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader back title="Proveedores" subtitle="Tus distribuidores. Les mandas el pedido por WhatsApp con un toque."
        action={<IconButton label="Agregar proveedor" className="!bg-yellow !text-ink" onClick={() => { setConfirmDel(false); setEditing({ categorias: [] }) }}><Icon name="plus" size={24} strokeWidth={2.6} /></IconButton>} />
      {list.loading && !list.data && <LoadingBlock rows={3} />}
      {list.error != null && !list.data && <ErrorState error={list.error} onRetry={list.reload} />}
      {list.data?.length === 0 && (
        <EmptyState emoji="🚚" title="Aún no tienes proveedores" text="Guarda el WhatsApp de tus distribuidores para mandarles el pedido recomendado ya escrito.">
          <PrimaryButton arrow onClick={() => setEditing({ categorias: [] })}>Agregar proveedor</PrimaryButton>
        </EmptyState>
      )}
      <ul className="flex flex-col gap-2">
        {list.data?.map((s) => (
          <li key={s.id}>
            <button className="card flex w-full items-center gap-3 p-4 text-left" onClick={() => { setConfirmDel(false); setEditing(s) }}>
              <span className="grid h-12 w-12 place-items-center rounded-full bg-yellow-soft text-yellow"><Icon name="truck" size={22} /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-bold">{s.nombre}</span>
                <span className="tabular block text-sm text-muted">+{s.whatsapp}</span>
                {s.categorias.length > 0 && <span className="block text-sm">{s.categorias.map((c) => categoryOf(c).emoji).join(' ')}</span>}
              </span>
              <Icon name="edit" size={20} className="text-faint" />
            </button>
          </li>
        ))}
      </ul>
      <p className="text-center text-xs text-faint">Los pedidos enviados con Pymex registran una comisión del 2 % que paga el distribuidor, nunca el tendero.</p>

      <Sheet open={editing !== null} onClose={() => setEditing(null)} title={editing?.id ? 'Editar proveedor' : 'Nuevo proveedor'}
        footer={<PrimaryButton onClick={save} loading={busy} disabled={!editing?.nombre?.trim() || (editing?.whatsapp ?? '').replace(/\D/g, '').length < 10}>Guardar</PrimaryButton>}>
        {editing && (
          <div className="flex flex-col gap-4">
            <Field label="Nombre" htmlFor="pvnombre"><TextInput id="pvnombre" value={editing.nombre ?? ''} maxLength={60} onChange={(e) => setEditing({ ...editing, nombre: e.target.value })} placeholder="Ej: Distribuidora El Sol" /></Field>
            <Field label="WhatsApp" htmlFor="pvwhats" hint="Celular colombiano de 10 dígitos"><TextInput id="pvwhats" inputMode="tel" value={editing.whatsapp ?? ''} onChange={(e) => setEditing({ ...editing, whatsapp: e.target.value })} placeholder="300 123 4567" /></Field>
            <div>
              <p className="mb-2 text-[15px] font-semibold">¿Qué te surte? (opcional)</p>
              <div className="flex flex-wrap gap-2">
                {CATEGORIES.map((c) => {
                  const on = editing.categorias?.includes(c.id) ?? false
                  return (
                    <button key={c.id} className="chip" aria-pressed={on} onClick={() => setEditing({ ...editing, categorias: on ? editing.categorias!.filter((x) => x !== c.id) : [...(editing.categorias ?? []), c.id] })}>
                      {c.emoji} {c.label}
                    </button>
                  )
                })}
              </div>
            </div>
            {editing.id && (!confirmDel
              ? <button className="flex min-h-12 items-center gap-2 font-bold text-red" onClick={() => setConfirmDel(true)}><Icon name="trash" size={20} /> Eliminar proveedor</button>
              : <div className="flex gap-2"><button className="btn-soft flex-1" onClick={() => setConfirmDel(false)}>Cancelar</button><button className="btn-soft flex-1 !bg-red !text-ink" onClick={remove}>Eliminar</button></div>)}
          </div>
        )}
      </Sheet>
    </div>
  )
}
