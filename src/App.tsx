import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { Header } from './components/Header'
import { StateMessage } from './components/ui/StateMessage'

function Placeholder({ title }: { title: string }) {
  return (
    <main className="page">
      <StateMessage title={title}>Coming soon. Waiting for listings.json.</StateMessage>
    </main>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <Header />
      <Routes>
        <Route path="/" element={<Placeholder title="Explore stays" />} />
        <Route path="/listings/:id" element={<Placeholder title="Listing" />} />
        <Route path="/trips" element={<Placeholder title="Your trips" />} />
        <Route path="*" element={<Placeholder title="Page not found" />} />
      </Routes>
    </BrowserRouter>
  )
}
