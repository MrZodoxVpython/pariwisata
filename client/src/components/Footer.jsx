import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useApp, useSite } from '../context/AppContext';
import { useRating, formatRating } from '../lib/useRating';
import Icon from './Icon';


export default function Footer() {
  const site = useSite();
  const { openPolicy } = useApp();
  const rating = useRating();
  const location = useLocation();
  const navigate = useNavigate();
  const whatsappHref = site.whatsapp || `https://wa.me/${site.phoneHref}`;

  const goToSection = (section) => (event) => {
    if (location.pathname !== '/') {
      event.preventDefault();
      navigate(`/#${section}`);
    }
  };

  const policyLink = (key) => (event) => {
    event.preventDefault();
    openPolicy(key);
  };

  return (
    <footer>
      <div className="wrap">
        <div className="footer-grid">
          <div className="footer-brand">
            <Link className="brand" to="/" aria-label="Canyoning Bali home">
              <picture>
                <source type="image/avif" srcSet="/assets/canyoning-bali-logo-192.avif 1x, /assets/canyoning-bali-logo-384.avif 2x" />
                <source type="image/webp" srcSet="/assets/canyoning-bali-logo-192.webp 1x, /assets/canyoning-bali-logo-384.webp 2x" />
                <img
                  className="brand-logo"
                  src="/assets/canyoning-bali-logo-192.webp"
                  alt="Canyoning Bali logo"
                  width="192"
                  height="192"
                  loading="lazy"
                  decoding="async"
                />
              </picture>
            </Link>
            <p>Canyoning adventures in North Bali. Local guides, real canyons and unforgettable days.</p>
            <div className="footer-rating"><span className="stars" aria-hidden="true">★★★★★</span><span>{`${formatRating(rating.rating)}/5 · ${rating.count} guest reviews`}</span></div>
            <div className="socials">
              <a href={site.instagram || 'https://www.instagram.com/canyoningbali/?hl=en'} target="_blank" rel="noopener noreferrer" aria-label="Instagram"><Icon name="instagram" /></a>
              <a href={site.facebook || 'https://www.facebook.com/canyoningbali/'} target="_blank" rel="noopener noreferrer" aria-label="Facebook"><Icon name="facebook" /></a>
              <a href={whatsappHref} target="_blank" rel="noopener noreferrer" aria-label="WhatsApp"><Icon name="wa" /></a>
              <a href="https://www.tripadvisor.com/Attraction_Review-g294226-d17382865-Reviews-Canyoning_Bali-Bali.html" target="_blank" rel="noopener noreferrer" aria-label="TripAdvisor"><Icon name="tripadvisor" /></a>
            </div>
          </div>
          <div>
            <h2 className="footer-heading">Explore</h2>
            <div className="footer-links">
              <a href="#top" onClick={goToSection('top')}>Home</a>
              <a href="#adventures" onClick={goToSection('adventures')}>Canyoning tour</a>
              <a href="#about" onClick={goToSection('about')}>About us</a>
              <a href="#faq" onClick={goToSection('faq')}>FAQ's</a>
              <a href="#contact" onClick={goToSection('contact')}>Contact us</a>
              <a href="#articles" onClick={goToSection('articles')}>Articles</a>
            </div>
          </div>
          <div>
            <h2 className="footer-heading">Contact</h2>
            <div className="footer-contact">
              <a href={whatsappHref} target="_blank" rel="noopener noreferrer"><Icon name="wa" /><span>WhatsApp: <span>{site.phone}</span></span></a>
              <a href={`mailto:${site.email}`}><Icon name="mail" /><span>{site.email}</span></a>
              <a href={`tel:+${site.phoneHref}`}><Icon name="phone" /><span>{site.phone}</span></a>
              <a href="https://maps.google.com/?q=Jl.+Raya+Bedugul+-+Singaraja,+Gitgit,+Sukasada,+Buleleng,+Bali+81161" target="_blank" rel="noopener noreferrer"><Icon name="pin" /><span>{site.address}</span></a>
              <span><Icon name="clock" /><span>{site.hours}</span></span>
            </div>
          </div>
          <div>
            <h2 className="footer-heading">Good to know</h2>
            <div className="footer-links">
              <a href="#" onClick={policyLink('cancellation')}>Cancellation &amp; weather</a>
              <a href="#" onClick={policyLink('safety')}>Safety commitment</a>
              <a href="#" onClick={policyLink('privacy')}>Privacy policy</a>
              <a href="#" onClick={policyLink('terms')}>Terms &amp; conditions</a>
              <a href={`mailto:${site.email}`}>Ask a question</a>
            </div>
          </div>
        </div>
        <div className="footer-partners">
          <div className="partner-group">
            <span className="partner-label">Member of</span>
            <div className="partner-logos">
              <span className="partner-logo"><img src="/assets/partners/indonesia-adventure-travel.png" alt="Indonesia Adventure Travel" width="200" height="71" loading="lazy" decoding="async" /></span>
              <span className="partner-logo"><img src="/assets/partners/partner-2.png" alt="Canyoning Bali partner" width="157" height="60" loading="lazy" decoding="async" /></span>
            </div>
          </div>
          <div className="partner-group">
            <span className="partner-label">Affiliate with</span>
            <div className="partner-logos">
              <span className="partner-logo"><img src="/assets/partners/affiliate.png" alt="Canyoning Bali affiliate" width="597" height="418" loading="lazy" decoding="async" /></span>
            </div>
          </div>
        </div>
        <div className="footer-bottom">
          <span>© <span>{new Date().getFullYear()}</span> Canyoning Bali. All rights reserved.</span>
          <span>Prices in IDR · Converted amounts are approximate</span>
        </div>
      </div>
    </footer>
  );
}