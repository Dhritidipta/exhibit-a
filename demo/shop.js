const TEAS = [
  ['Darjeeling second flush', 'Muscatel, amber, no milk', 640, '#c47a2c'],
  ['Assam CTC', 'Strong enough for a night deploy', 280, '#7a3417'],
  ['Nilgiri frost', 'Light and floral, picked in January', 520, '#d9a441'],
  ['Kangra green', 'Grassy, best at 75 degrees', 460, '#8a9a3b'],
  ['Masala blend', 'Ginger first, then cardamom', 320, '#9c4a22'],
  ['Kolkata lemon', 'Black salt, lime, station platform', 240, '#c9922e'],
];
const basket = JSON.parse(sessionStorage.basket ?? '[]');
const showCount = () => { document.querySelector('#count').textContent = basket.length; };

document.querySelector('#teas').append(...TEAS.map(([name, taste, price, colour]) => {
  const item = document.createElement('li');
  item.innerHTML = `<i style="background:${colour}"></i><h2>${name}</h2><p>${taste}</p><footer><b>₹${price}</b><button>Add to basket</button></footer>`;
  item.querySelector('button').addEventListener('click', () => {
    basket.push({ name, price });
    sessionStorage.basket = JSON.stringify(basket);
    showCount();
  });
  return item;
}));
showCount();
