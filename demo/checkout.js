const basket = JSON.parse(sessionStorage.basket ?? '[]');
const form = document.querySelector('#order');
const result = document.querySelector('#result');

document.querySelector('#lines').append(...basket.map(({ name, price }) => Object.assign(document.createElement('li'), { textContent: `${name}, ₹${price}` })));
document.querySelector('#total').textContent = `₹${basket.reduce((sum, { price }) => sum + price, 0)}`;

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const order = { ...Object.fromEntries(new FormData(form)), items: basket };
  result.className = 'bad';
  result.textContent = 'Something went wrong. Please try again.';
  const response = await fetch('/api/orders', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(order) });
  const receipt = await response.json();
  const reference = receipt.id.toUpperCase();
  result.className = 'good';
  result.textContent = `Thank you. Your order is ${reference}.`;
});
