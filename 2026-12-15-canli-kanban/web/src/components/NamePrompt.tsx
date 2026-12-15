import { useState } from 'react';

export function NamePrompt({ onSubmit }: { onSubmit: (name: string) => void }) {
  const [name, setName] = useState('');
  return (
    <div className="center-screen">
      <form
        className="panel name-prompt"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onSubmit(name);
        }}
      >
        <h1>Canlı Kanban</h1>
        <p>Panoda diğer kişilere bu adla görüneceksin.</p>
        <label htmlFor="display-name">Adın</label>
        <input
          id="display-name"
          value={name}
          maxLength={40}
          autoFocus
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit" className="primary" disabled={!name.trim()}>
          Devam et
        </button>
      </form>
    </div>
  );
}
