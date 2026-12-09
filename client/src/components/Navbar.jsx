import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useApp, useSite } from '../context/AppContext';
import { useRating, formatRating } from '../lib/useRating';
import Icon from './Icon';

const navLinks = [
  { section: 'top', label: 'Home' },
  { section: 'adventures', label: 'Canyoning Tour' },
  { section: 'about', label: 'About Us' },
  { section: 'faq', label: "FAQ's" },
  { section: 'contact', label: 'Contact Us' },
  { section: 'articles', label: 'Articles' },
];


export default function Navbar() {
  const site = useSite();
  const { currency, setCurrency, openBooking, language, toggleLanguage } = useApp();
  const rating = useRating();
  const location = useLocation();
  const navigate = useNavigate();
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem('cb-theme') || 'light';
    } catch (err) {
      return 'light';
    }
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    // Keep native widgets (light/dark form controls, scrollbars) in sync with
    // the site theme. The inline script in index.html does this for the first
    // paint; this covers every toggle afterwards.
    document.documentElement.style.colorScheme = theme;
    const scheme = document.querySelector('meta[name="color-scheme"]');
    if (scheme) scheme.setAttribute('content', theme);
    const themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) themeColor.setAttribute('content', theme === 'dark' ? '#0B161E' : '#0093DD');
    try {
      localStorage.setItem('cb-theme', theme);
    } catch (err) {
      /* ignore */
    }
  }, [theme]);

  useEffect(() => {
    const header = document.getElementById('siteHeader');
    if (!header) return undefined;
    const onScroll = () => {
      const hero = document.getElementById('top');
      const limit = hero ? hero.getBoundingClientRect().bottom - header.offsetHeight : 8;
      header.classList.toggle('scrolled', window.scrollY >= limit);
      document.body.classList.toggle('topbar-hidden', window.scrollY > 0);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    onScroll();
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [location.pathname]);

  const goToSection = (section) => (event) => {
    if (location.pathname !== '/') {
      event.preventDefault();
      navigate(`/#${section}`);
    }
  };

  const whatsappHref = site.whatsapp || `https://wa.me/${site.phoneHref}`;

  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>

      <div className="topbar">
        <div className="wrap topbar-inner">
          <span className="topbar-note"><span className="pulse" /> Canyoning in North Bali · Guides since 2016</span>
          <div className="topbar-right">
            <a href="#reviews" onClick={goToSection('reviews')} className="topbar-rating" aria-label={`${formatRating(rating.rating)} out of 5 from ${rating.count} reviews`}>
              <span className="stars" aria-hidden="true">★★★★★</span> <strong>{formatRating(rating.rating)}</strong> <span>({rating.count} reviews)</span>
            </a>
            <div className="currency-wrap">
              <label htmlFor="currencySelect">Currency</label>
              <select
                id="currencySelect"
                className="currency-select"
                aria-label="Display currency"
                value={currency}
                onChange={(event) => setCurrency(event.target.value)}
              >
                <option value="IDR">IDR</option>
                <option value="USD">USD</option>
                <option value="EUR">EUR</option>
                <option value="AUD">AUD</option>
                <option value="CNY">CNY</option>
              </select>
            </div>
            <button
              type="button"
              className="lang-toggle"
              onClick={toggleLanguage}
              aria-label="Change language"
              title="Change language"
            >
              <span className={language === 'en' ? 'active' : undefined} data-no-translate>EN</span>
              <span className="lang-sep" aria-hidden="true" data-no-translate>/</span>
              <span className={language === 'id' ? 'active' : undefined} data-no-translate>ID</span>
              <span className="lang-sep" aria-hidden="true" data-no-translate>/</span>
              <span className={language === 'zh' ? 'active' : undefined} data-no-translate>中文</span>
            </button>
            <a className="topbar-link" href={whatsappHref} target="_blank" rel="noopener noreferrer">
              WhatsApp us <Icon name="arrow" />
            </a>
          </div>
        </div>
      </div>

      <header className="site-header" id="siteHeader">
        <div className="wrap nav">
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
                decoding="async"
              />
            </picture>
          </Link>
          <nav className="navlinks" aria-label="Main navigation">
            {navLinks.map((link) => (
              <a key={link.section} href={`#${link.section}`} onClick={goToSection(link.section)}>
                {link.label}
              </a>
            ))}
          </nav>
          <div className="nav-actions">
            <button className="btn btn-primary header-book" type="button" onClick={() => openBooking()}>
              <span className="hide-mobile">Check availability</span><span className="show-mobile">Book</span> <Icon name="arrow" />
            </button>
            <button
              className="theme-toggle"
              id="themeToggle"
              type="button"
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              aria-pressed={theme === 'dark'}
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            >
              <span className="theme-icon theme-icon-moon"><Icon name="moon" /></span>
              <span className="theme-icon theme-icon-sun"><Icon name="sun" /></span>
            </button>
          </div>
        </div>
      </header>
    </>
  );
}