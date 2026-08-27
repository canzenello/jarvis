import requests



class LLMClient:
  def __init__(self, api_url="http://localhost:1234/v1/completions"):
    self.api_url= api_url
    self.model = "Default-Model"
    
    
  def ask(self, messages, temperature=0.8):
    payload = {
      "model": self.model,
      "messages": messages,
      "temperature": temperature,
      "stream": True,
    }
    
    response = requests.post(self.api_url, json=payload)
    response.raise_for_status()[0]
    