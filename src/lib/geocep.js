// CEP → endereço + coordenada certa.
// O BrasilAPI costuma devolver o centro da cidade; e rua com o mesmo nome em vários
// trechos (ex.: Av. Pref. Dulcídio Cardoso, da Barra ao Recreio) confunde o mapa.
// Então: pega os trechos da rua no OpenStreetMap e escolhe o que tem o MESMO CEP;
// senão, busca pelo CEP; senão, pelo bairro; por último, a coordenada do BrasilAPI.
const NOMI = 'https://nominatim.openstreetmap.org/search'
const dig = s => String(s || '').replace(/\D/g, '')

async function nomi(params) {
  const qs = new URLSearchParams({ format: 'json', countrycodes: 'br', addressdetails: '1', ...params })
  try { const r = await fetch(`${NOMI}?${qs}`); return r.ok ? await r.json() : [] } catch { return [] }
}
const ponto = x => ({ lat: Math.round(parseFloat(x.lat) * 1e5) / 1e5, lng: Math.round(parseFloat(x.lon) * 1e5) / 1e5 })

export async function geoCep(cepIn) {
  const cep = dig(cepIn)
  const r = await fetch(`https://brasilapi.com.br/api/cep/v2/${cep}`)
  if (!r.ok) throw new Error('CEP não encontrado')
  const d = await r.json()
  const info = { rua: d.street || '', bairro: d.neighborhood || '', cidade: d.city || '', uf: d.state || '' }
  const cidade = [d.city, d.state, 'Brazil'].filter(Boolean).join(', ')

  if (d.street) {
    const lista = await nomi({ q: [d.street, d.neighborhood, cidade].filter(Boolean).join(', '), limit: '15' })
    const igual = lista.find(x => dig(x.address?.postcode) === cep)
    if (igual) return { ...info, ...ponto(igual), preciso: true }
    const pc = await nomi({ postalcode: `${cep.slice(0, 5)}-${cep.slice(5)}`, country: 'br', limit: '1' })
    if (pc[0]) return { ...info, ...ponto(pc[0]), preciso: true }
    const perto = lista.find(x => dig(x.address?.postcode).slice(0, 5) === cep.slice(0, 5)) || (lista.length === 1 ? lista[0] : null)
    if (perto) return { ...info, ...ponto(perto) }
  } else {
    const pc = await nomi({ postalcode: `${cep.slice(0, 5)}-${cep.slice(5)}`, country: 'br', limit: '1' })
    if (pc[0]) return { ...info, ...ponto(pc[0]), preciso: true }
  }
  if (d.neighborhood) {
    const b = await nomi({ q: [d.neighborhood, cidade].join(', '), limit: '1' })
    if (b[0]) return { ...info, ...ponto(b[0]) }
  }
  const lat = parseFloat(d.location?.coordinates?.latitude), lng = parseFloat(d.location?.coordinates?.longitude)
  if (lat && lng) return { ...info, lat: Math.round(lat * 1e5) / 1e5, lng: Math.round(lng * 1e5) / 1e5 }
  throw new Error('Não achei esse CEP no mapa')
}
