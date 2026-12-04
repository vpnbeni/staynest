import { BrowserRouter, Link, Route, Routes } from 'react-router-dom'
import { Header } from './components/Header'
import { StateMessage } from './components/ui/StateMessage'
import { TripsProvider } from './state/TripsContext'
import { ExplorePage } from './pages/ExplorePage'
import { ListingPage } from './pages/ListingPage'
import { TripsPage } from './pages/TripsPage'
import { DesignSystemPage } from './pages/DesignSystemPage'

export default function App() {
  return (
    <TripsProvider>
      <BrowserRouter>
        <Header />
        <Routes>
          <Route path="/" element={<ExplorePage />} />
          <Route path="/listings/:id" element={<ListingPage />} />
          <Route path="/trips" element={<TripsPage />} />
          <Route path="/design" element={<DesignSystemPage />} />
          <Route
            path="*"
            element={
              <main className="page">
                <StateMessage title="Page not found"><Link to="/" className="btn btn--secondary">Back to all stays</Link></StateMessage>
              </main>
            }
          />
        </Routes>
      </BrowserRouter>
    </TripsProvider>
  )
}
