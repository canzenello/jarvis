(async () => {
  const post = async (message) => {
    const response = await fetch('http://localhost:3000/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message })
    });
    return response.json();
  };

  const r1 = await post('Play California love.');
  const r2 = await post('remember what you did');
  const r3 = await post('show action memory');

  console.log('R1=' + r1.text);
  console.log('R2=' + r2.text);
  console.log('R3=' + r3.text);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
