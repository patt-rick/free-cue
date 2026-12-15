import { useEffect, useState } from 'react'
import { Control } from './screens/control/Control'
import { Display } from './screens/display/Display'
import { Presenter } from './screens/presenter/Presenter'

export interface Route {
  screen: 'control' | 'display' | 'presenter'
  listId: string | null
  output: string | null
}

export function parseRoute(hash: string): Route {
  const h = hash.replace(/^#/, '')
  const [p, q = ''] = h.split('?')
  const params = new URLSearchParams(q)
  const name = p.replace(/^\//, '')
  const screen = name === 'display' || name === 'presenter' ? name : 'control'
  return { screen, listId: params.get('list'), output: params.get('output') }
}

export function App() {
  const [route, setRoute] = useState(() => parseRoute(location.hash))
  useEffect(() => {
    const on = () => setRoute(parseRoute(location.hash))
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])

  if (route.screen === 'display') return <Display listId={route.listId} output={route.output} />
  if (route.screen === 'presenter') return <Presenter listId={route.listId} />
  return <Control initialListId={route.listId} />
}
