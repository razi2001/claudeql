// Mailboxes anyone can open: never a company's own domain.
const HOSTS = new Set(
  `gmail.com googlemail.com msn.com ymail.com rocketmail.com icloud.com me.com mac.com aol.com aol.fr aim.com proton.me
  protonmail.com protonmail.ch pm.me mail.com email.com zoho.com zohomail.com zohomail.eu yandex.com yandex.ru ya.ru
  hey.com fastmail.com fastmail.fm hushmail.com tutanota.com tutanota.de tutamail.com tuta.io tuta.com keemail.me
  posteo.de posteo.net mailbox.org disroot.org riseup.net duck.com rediffmail.com inbox.com passport.com
  windowslive.com orange.fr wanadoo.fr free.fr laposte.net sfr.fr neuf.fr bbox.fr numericable.fr aliceadsl.fr
  cegetel.net club-internet.fr web.de t-online.de freenet.de arcor.de bluewin.ch libero.it virgilio.it tiscali.it
  alice.it tin.it skynet.be telenet.be ziggo.nl kpnmail.nl home.nl btinternet.com ntlworld.com virginmedia.com
  blueyonder.co.uk sky.com talktalk.net comcast.net verizon.net att.net sbcglobal.net bellsouth.net cox.net
  charter.net earthlink.net shaw.ca rogers.com sympatico.ca bigpond.com optusnet.com.au uol.com.br bol.com.br
  terra.com.br seznam.cz wp.pl o2.pl onet.pl interia.pl op.pl abv.bg ukr.net mail.ru inbox.ru bk.ru list.ru
  rambler.ru qq.com foxmail.com 163.com 126.com sina.com sina.cn sohu.com yeah.net naver.com daum.net hanmail.net
  nate.com docomo.ne.jp ezweb.ne.jp mailinator.com yopmail.com yopmail.fr yopmail.net guerrillamail.com
  sharklasers.com 10minutemail.com tempmail.com temp-mail.org trashmail.com getnada.com maildrop.cc dispostable.com
  moakt.com mohmal.com mail.tm users.noreply.github.com privaterelay.appleid.com`.split(/\s+/),
);
/** One name under many countries: hotmail.fr, yahoo.co.uk, gmx.net. */
const FAMILY = /^(?:hotmail|outlook|live|yahoo|gmx)\.[a-z]{2,3}(?:\.[a-z]{2})?$/;

export const isPublicMail = (domain) => {
  const d = String(domain ?? '').toLowerCase();
  return HOSTS.has(d) || FAMILY.test(d);
};
