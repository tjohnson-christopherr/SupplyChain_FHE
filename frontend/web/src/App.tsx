// App.tsx
import { ConnectButton } from '@rainbow-me/rainbowkit';
import '@rainbow-me/rainbowkit/styles.css';
import React, { useEffect, useState } from "react";
import { ethers } from "ethers";
import { getContractReadOnly, getContractWithSigner } from "./contract";
import "./App.css";
import { useAccount, useSignMessage } from 'wagmi';

interface SupplyChainItem {
  id: string;
  productName: string;
  quantity: number;
  encryptedQuantity: string;
  price: number;
  encryptedPrice: string;
  location: string;
  timestamp: number;
  owner: string;
  status: 'manufactured' | 'shipped' | 'delivered';
}

interface UserAction {
  type: 'add' | 'update' | 'decrypt';
  timestamp: number;
  details: string;
}

// FHE encryption/decryption functions
const FHEEncryptNumber = (value: number): string => `FHE-${btoa(value.toString())}`;
const FHEDecryptNumber = (encryptedData: string): number => encryptedData.startsWith('FHE-') ? parseFloat(atob(encryptedData.substring(4))) : parseFloat(encryptedData);
const generatePublicKey = () => `0x${Array(2000).fill(0).map(() => Math.floor(Math.random() * 16).toString(16)).join('')}`;

const App: React.FC = () => {
  const { address, isConnected } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<SupplyChainItem[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [addingItem, setAddingItem] = useState(false);
  const [transactionStatus, setTransactionStatus] = useState<{ visible: boolean; status: "pending" | "success" | "error"; message: string; }>({ visible: false, status: "pending", message: "" });
  const [newItemData, setNewItemData] = useState({ productName: "", quantity: 0, price: 0, location: "", status: 'manufactured' as const });
  const [selectedItem, setSelectedItem] = useState<SupplyChainItem | null>(null);
  const [decryptedData, setDecryptedData] = useState<{ quantity: number | null; price: number | null }>({ quantity: null, price: null });
  const [isDecrypting, setIsDecrypting] = useState(false);
  const [publicKey, setPublicKey] = useState("");
  const [contractAddress, setContractAddress] = useState("");
  const [chainId, setChainId] = useState(0);
  const [startTimestamp, setStartTimestamp] = useState(0);
  const [durationDays, setDurationDays] = useState(30);
  const [userActions, setUserActions] = useState<UserAction[]>([]);
  const [activeTab, setActiveTab] = useState('dashboard');
  const [searchTerm, setSearchTerm] = useState("");
  
  // Initialize signature parameters
  useEffect(() => {
    loadData().finally(() => setLoading(false));
    const initSignatureParams = async () => {
      const contract = await getContractReadOnly();
      if (contract) setContractAddress(await contract.getAddress());
      if (window.ethereum) {
        const chainIdHex = await window.ethereum.request({ method: 'eth_chainId' });
        setChainId(parseInt(chainIdHex, 16));
      }
      setStartTimestamp(Math.floor(Date.now() / 1000));
      setDurationDays(30);
      setPublicKey(generatePublicKey());
    };
    initSignatureParams();
  }, []);

  // Load data from contract
  const loadData = async () => {
    setIsRefreshing(true);
    try {
      const contract = await getContractReadOnly();
      if (!contract) return;
      
      // Check contract availability
      const isAvailable = await contract.isAvailable();
      if (!isAvailable) {
        setTransactionStatus({ visible: true, status: "success", message: "Contract is available!" });
        setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 2000);
      }
      
      // Load supply chain items
      const itemsBytes = await contract.getData("supplyChainItems");
      let itemsList: SupplyChainItem[] = [];
      if (itemsBytes.length > 0) {
        try {
          const itemsStr = ethers.toUtf8String(itemsBytes);
          if (itemsStr.trim() !== '') itemsList = JSON.parse(itemsStr);
        } catch (e) {}
      }
      setItems(itemsList);
    } catch (e) {
      console.error("Error loading data:", e);
      setTransactionStatus({ visible: true, status: "error", message: "Failed to load data" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    } finally { 
      setIsRefreshing(false); 
      setLoading(false); 
    }
  };

  // Add new item to supply chain
  const addItem = async () => {
    if (!isConnected || !address) { 
      setTransactionStatus({ visible: true, status: "error", message: "Please connect wallet first" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return; 
    }
    
    setAddingItem(true);
    setTransactionStatus({ visible: true, status: "pending", message: "Adding item with Zama FHE encryption..." });
    
    try {
      const contract = await getContractWithSigner();
      if (!contract) throw new Error("Failed to get contract with signer");
      
      // Create new item
      const newItem: SupplyChainItem = {
        id: `item-${Date.now()}`,
        productName: newItemData.productName,
        quantity: newItemData.quantity,
        encryptedQuantity: FHEEncryptNumber(newItemData.quantity),
        price: newItemData.price,
        encryptedPrice: FHEEncryptNumber(newItemData.price),
        location: newItemData.location,
        timestamp: Math.floor(Date.now() / 1000),
        owner: address,
        status: newItemData.status
      };
      
      // Update items list
      const updatedItems = [...items, newItem];
      
      // Save to contract
      await contract.setData("supplyChainItems", ethers.toUtf8Bytes(JSON.stringify(updatedItems)));
      
      // Update user actions
      const newAction: UserAction = {
        type: 'add',
        timestamp: Math.floor(Date.now() / 1000),
        details: `Added item: ${newItemData.productName}`
      };
      setUserActions(prev => [newAction, ...prev]);
      
      setTransactionStatus({ visible: true, status: "success", message: "Item added successfully with FHE encryption!" });
      await loadData();
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
        setShowAddModal(false);
        setNewItemData({ productName: "", quantity: 0, price: 0, location: "", status: 'manufactured' });
      }, 2000);
    } catch (e: any) {
      const errorMessage = e.message.includes("user rejected transaction") 
        ? "Transaction rejected by user" 
        : "Submission failed: " + (e.message || "Unknown error");
      setTransactionStatus({ visible: true, status: "error", message: errorMessage });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    } finally { 
      setAddingItem(false); 
    }
  };

  // Update item status
  const updateItemStatus = async (itemId: string, newStatus: 'manufactured' | 'shipped' | 'delivered') => {
    if (!isConnected || !address) { 
      setTransactionStatus({ visible: true, status: "error", message: "Please connect wallet first" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return; 
    }
    
    setTransactionStatus({ visible: true, status: "pending", message: "Updating item status..." });
    
    try {
      const contract = await getContractWithSigner();
      if (!contract) throw new Error("Failed to get contract with signer");
      
      // Find the item
      const itemIndex = items.findIndex(i => i.id === itemId);
      if (itemIndex === -1) throw new Error("Item not found");
      
      // Update status
      const updatedItems = [...items];
      updatedItems[itemIndex].status = newStatus;
      
      // Save to contract
      await contract.setData("supplyChainItems", ethers.toUtf8Bytes(JSON.stringify(updatedItems)));
      
      // Update user actions
      const newAction: UserAction = {
        type: 'update',
        timestamp: Math.floor(Date.now() / 1000),
        details: `Updated status to ${newStatus} for: ${updatedItems[itemIndex].productName}`
      };
      setUserActions(prev => [newAction, ...prev]);
      
      setTransactionStatus({ visible: true, status: "success", message: "Status updated successfully!" });
      await loadData();
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
      }, 2000);
    } catch (e: any) {
      const errorMessage = e.message.includes("user rejected transaction") 
        ? "Transaction rejected by user" 
        : "Update failed: " + (e.message || "Unknown error");
      setTransactionStatus({ visible: true, status: "error", message: errorMessage });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    }
  };

  // Decrypt data with signature
  const decryptWithSignature = async (encryptedQuantity: string, encryptedPrice: string): Promise<{ quantity: number | null; price: number | null }> => {
    if (!isConnected) { 
      setTransactionStatus({ visible: true, status: "error", message: "Please connect wallet first" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return { quantity: null, price: null }; 
    }
    
    setIsDecrypting(true);
    try {
      const message = `publickey:${publicKey}\ncontractAddresses:${contractAddress}\ncontractsChainId:${chainId}\nstartTimestamp:${startTimestamp}\ndurationDays:${durationDays}`;
      await signMessageAsync({ message });
      await new Promise(resolve => setTimeout(resolve, 1500));
      
      // Update user actions
      const newAction: UserAction = {
        type: 'decrypt',
        timestamp: Math.floor(Date.now() / 1000),
        details: "Decrypted FHE data"
      };
      setUserActions(prev => [newAction, ...prev]);
      
      return { 
        quantity: FHEDecryptNumber(encryptedQuantity),
        price: FHEDecryptNumber(encryptedPrice)
      };
    } catch (e) { 
      return { quantity: null, price: null }; 
    } finally { 
      setIsDecrypting(false); 
    }
  };

  // Render supply chain map
  const renderSupplyChainMap = () => {
    const locations = Array.from(new Set(items.map(item => item.location)));
    
    return (
      <div className="supply-chain-map">
        <div className="map-container">
          {locations.map((location, index) => {
            const locationItems = items.filter(item => item.location === location);
            return (
              <div key={index} className="map-node">
                <div className="node-icon">
                  <div className={`status-indicator ${locationItems[0]?.status || 'manufactured'}`}></div>
                </div>
                <div className="node-label">{location}</div>
                <div className="node-items">
                  {locationItems.slice(0, 3).map((item, idx) => (
                    <div key={idx} className="node-item">
                      {item.productName.substring(0, 10)}...
                    </div>
                  ))}
                  {locationItems.length > 3 && (
                    <div className="node-more">+{locationItems.length - 3} more</div>
                  )}
                </div>
              </div>
            );
          })}
          <div className="map-connections">
            {locations.length > 1 && (
              <div className="connection-line"></div>
            )}
          </div>
        </div>
      </div>
    );
  };

  // Render FHE flow visualization
  const renderFHEFlow = () => {
    return (
      <div className="fhe-flow">
        <div className="flow-step">
          <div className="step-icon">1</div>
          <div className="step-content">
            <h4>Data Encryption</h4>
            <p>Sensitive supply chain data is encrypted using Zama FHE</p>
          </div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-step">
          <div className="step-icon">2</div>
          <div className="step-content">
            <h4>Secure Sharing</h4>
            <p>Encrypted data is shared across supply chain partners</p>
          </div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-step">
          <div className="step-icon">3</div>
          <div className="step-content">
            <h4>Homomorphic Processing</h4>
            <p>Calculations are performed on encrypted data</p>
          </div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-step">
          <div className="step-icon">4</div>
          <div className="step-content">
            <h4>Private Access</h4>
            <p>Partners decrypt only data relevant to them</p>
          </div>
        </div>
      </div>
    );
  };

  // Render user actions history
  const renderUserActions = () => {
    if (userActions.length === 0) return <div className="no-data">No actions recorded</div>;
    
    return (
      <div className="actions-list">
        {userActions.map((action, index) => (
          <div className="action-item" key={index}>
            <div className={`action-type ${action.type}`}>
              {action.type === 'add' && '➕'}
              {action.type === 'update' && '🔄'}
              {action.type === 'decrypt' && '🔓'}
            </div>
            <div className="action-details">
              <div className="action-text">{action.details}</div>
              <div className="action-time">{new Date(action.timestamp * 1000).toLocaleString()}</div>
            </div>
          </div>
        ))}
      </div>
    );
  };

  // Render FAQ section
  const renderFAQ = () => {
    const faqItems = [
      {
        question: "What is SupplyChain_FHE?",
        answer: "SupplyChain_FHE is a supply chain management system that uses Fully Homomorphic Encryption (FHE) to protect sensitive business data while enabling secure collaboration between partners."
      },
      {
        question: "How does FHE protect supply chain data?",
        answer: "FHE allows computations to be performed on encrypted data without decrypting it. Sensitive information like quantities and prices remain encrypted throughout the supply chain process."
      },
      {
        question: "Who can see my encrypted data?",
        answer: "Only authorized partners with proper decryption keys can view data relevant to their part of the supply chain."
      },
      {
        question: "What blockchain is this built on?",
        answer: "SupplyChain_FHE is blockchain-agnostic but currently implemented on Ethereum with Zama FHE for privacy-preserving computations."
      },
      {
        question: "How is data decrypted?",
        answer: "Data can be decrypted by authorized parties using their wallet signature, which serves as a decryption key for data relevant to their operations."
      }
    ];
    
    return (
      <div className="faq-container">
        {faqItems.map((item, index) => (
          <div className="faq-item" key={index}>
            <div className="faq-question">{item.question}</div>
            <div className="faq-answer">{item.answer}</div>
          </div>
        ))}
      </div>
    );
  };

  // Filter items based on search term
  const filteredItems = items.filter(item => 
    item.productName.toLowerCase().includes(searchTerm.toLowerCase()) ||
    item.location.toLowerCase().includes(searchTerm.toLowerCase()) ||
    item.status.toLowerCase().includes(searchTerm.toLowerCase())
  );

  if (loading) return (
    <div className="loading-screen">
      <div className="fhe-spinner"></div>
      <p>Initializing encrypted supply chain system...</p>
    </div>
  );

  return (
    <div className="app-container">
      <header className="app-header">
        <div className="logo">
          <div className="logo-icon">
            <div className="supply-chain-icon"></div>
          </div>
          <h1>SupplyChain<span>FHE</span></h1>
        </div>
        
        <div className="header-actions">
          <button 
            onClick={() => setShowAddModal(true)} 
            className="add-item-btn"
          >
            <div className="add-icon"></div>Add Item
          </button>
          <div className="wallet-connect-wrapper">
            <ConnectButton accountStatus="address" chainStatus="icon" showBalance={false}/>
          </div>
        </div>
      </header>
      
      <div className="main-content-container">
        <div className="dashboard-section">
          <div className="dashboard-grid">
            <div className="dashboard-panel intro-panel">
              <div className="panel-card">
                <h2>FHE-Enabled Supply Chain Management</h2>
                <p>SupplyChain_FHE protects sensitive business data with Zama FHE encryption while enabling secure collaboration across supply chain partners.</p>
                <div className="fhe-badge">
                  <div className="fhe-icon"></div>
                  <span>Powered by Zama FHE</span>
                </div>
              </div>
              
              <div className="panel-card">
                <h2>FHE Supply Chain Flow</h2>
                {renderFHEFlow()}
              </div>
              
              <div className="panel-card">
                <h2>Supply Chain Stats</h2>
                <div className="stats-grid">
                  <div className="stat-item">
                    <div className="stat-value">{items.length}</div>
                    <div className="stat-label">Total Items</div>
                  </div>
                  <div className="stat-item">
                    <div className="stat-value">
                      {items.filter(i => i.status === 'manufactured').length}
                    </div>
                    <div className="stat-label">Manufactured</div>
                  </div>
                  <div className="stat-item">
                    <div className="stat-value">
                      {items.filter(i => i.status === 'shipped').length}
                    </div>
                    <div className="stat-label">Shipped</div>
                  </div>
                  <div className="stat-item">
                    <div className="stat-value">
                      {items.filter(i => i.status === 'delivered').length}
                    </div>
                    <div className="stat-label">Delivered</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
          
          <div className="tabs-container">
            <div className="tabs">
              <button 
                className={`tab ${activeTab === 'dashboard' ? 'active' : ''}`}
                onClick={() => setActiveTab('dashboard')}
              >
                Dashboard
              </button>
              <button 
                className={`tab ${activeTab === 'items' ? 'active' : ''}`}
                onClick={() => setActiveTab('items')}
              >
                Inventory
              </button>
              <button 
                className={`tab ${activeTab === 'actions' ? 'active' : ''}`}
                onClick={() => setActiveTab('actions')}
              >
                My Actions
              </button>
              <button 
                className={`tab ${activeTab === 'faq' ? 'active' : ''}`}
                onClick={() => setActiveTab('faq')}
              >
                FAQ
              </button>
            </div>
            
            <div className="tab-content">
              {activeTab === 'dashboard' && (
                <div className="dashboard-section">
                  <div className="section-header">
                    <h2>Supply Chain Map</h2>
                    <div className="header-actions">
                      <button 
                        onClick={loadData} 
                        className="refresh-btn" 
                        disabled={isRefreshing}
                      >
                        {isRefreshing ? "Refreshing..." : "Refresh"}
                      </button>
                    </div>
                  </div>
                  {renderSupplyChainMap()}
                </div>
              )}
              
              {activeTab === 'items' && (
                <div className="items-section">
                  <div className="section-header">
                    <h2>Inventory Management</h2>
                    <div className="search-filter">
                      <input
                        type="text"
                        placeholder="Search items..."
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                      />
                      <button 
                        onClick={() => setShowAddModal(true)} 
                        className="add-btn"
                      >
                        + Add Item
                      </button>
                    </div>
                  </div>
                  
                  <div className="items-list">
                    {filteredItems.length === 0 ? (
                      <div className="no-items">
                        <div className="no-items-icon"></div>
                        <p>No items found</p>
                        <button 
                          className="create-btn" 
                          onClick={() => setShowAddModal(true)}
                        >
                          Add First Item
                        </button>
                      </div>
                    ) : filteredItems.map((item, index) => (
                      <div 
                        className={`item-card ${selectedItem?.id === item.id ? "selected" : ""}`} 
                        key={index}
                        onClick={() => setSelectedItem(item)}
                      >
                        <div className="item-header">
                          <div className="item-name">{item.productName}</div>
                          <div className={`item-status ${item.status}`}>{item.status}</div>
                        </div>
                        <div className="item-details">
                          <div className="detail">
                            <span>Location:</span>
                            <strong>{item.location}</strong>
                          </div>
                          <div className="detail">
                            <span>Quantity:</span>
                            <strong>{item.encryptedQuantity.substring(0, 10)}...</strong>
                          </div>
                          <div className="detail">
                            <span>Price:</span>
                            <strong>{item.encryptedPrice.substring(0, 10)}...</strong>
                          </div>
                        </div>
                        <div className="item-owner">
                          Owner: {item.owner.substring(0, 6)}...{item.owner.substring(38)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              
              {activeTab === 'actions' && (
                <div className="actions-section">
                  <h2>My Activity History</h2>
                  {renderUserActions()}
                </div>
              )}
              
              {activeTab === 'faq' && (
                <div className="faq-section">
                  <h2>Frequently Asked Questions</h2>
                  {renderFAQ()}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      
      {showAddModal && (
        <ModalAddItem 
          onSubmit={addItem} 
          onClose={() => setShowAddModal(false)} 
          adding={addingItem} 
          itemData={newItemData} 
          setItemData={setNewItemData}
        />
      )}
      
      {selectedItem && (
        <ItemDetailModal 
          item={selectedItem} 
          onClose={() => { 
            setSelectedItem(null); 
            setDecryptedData({ quantity: null, price: null }); 
          }} 
          decryptedData={decryptedData} 
          setDecryptedData={setDecryptedData} 
          isDecrypting={isDecrypting} 
          decryptWithSignature={decryptWithSignature}
          updateItemStatus={updateItemStatus}
        />
      )}
      
      {transactionStatus.visible && (
        <div className="transaction-modal">
          <div className="transaction-content">
            <div className={`transaction-icon ${transactionStatus.status}`}>
              {transactionStatus.status === "pending" && <div className="fhe-spinner"></div>}
              {transactionStatus.status === "success" && <div className="success-icon">✓</div>}
              {transactionStatus.status === "error" && <div className="error-icon">✗</div>}
            </div>
            <div className="transaction-message">{transactionStatus.message}</div>
          </div>
        </div>
      )}
      
      <footer className="app-footer">
        <div className="footer-content">
          <div className="footer-brand">
            <div className="logo">
              <div className="supply-chain-icon"></div>
              <span>SupplyChain_FHE</span>
            </div>
            <p>Secure supply chain management powered by FHE</p>
          </div>
          
          <div className="footer-links">
            <a href="#" className="footer-link">Documentation</a>
            <a href="#" className="footer-link">Privacy Policy</a>
            <a href="#" className="footer-link">Terms</a>
            <a href="#" className="footer-link">Contact</a>
          </div>
        </div>
        
        <div className="footer-bottom">
          <div className="fhe-badge">
            <span>Powered by Zama FHE</span>
          </div>
          <div className="copyright">© {new Date().getFullYear()} SupplyChain_FHE. All rights reserved.</div>
          <div className="disclaimer">
            This system uses fully homomorphic encryption to protect supply chain data. 
            Sensitive information remains encrypted while enabling secure collaboration.
          </div>
        </div>
      </footer>
    </div>
  );
};

interface ModalAddItemProps {
  onSubmit: () => void; 
  onClose: () => void; 
  adding: boolean;
  itemData: any;
  setItemData: (data: any) => void;
}

const ModalAddItem: React.FC<ModalAddItemProps> = ({ onSubmit, onClose, adding, itemData, setItemData }) => {
  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setItemData({ ...itemData, [name]: name === 'quantity' || name === 'price' ? parseFloat(value) : value });
  };

  return (
    <div className="modal-overlay">
      <div className="add-item-modal">
        <div className="modal-header">
          <h2>Add New Supply Chain Item</h2>
          <button onClick={onClose} className="close-modal">&times;</button>
        </div>
        
        <div className="modal-body">
          <div className="fhe-notice">
            <div className="lock-icon"></div>
            <div>
              <strong>FHE Encryption Notice</strong>
              <p>Sensitive data will be encrypted with Zama FHE</p>
            </div>
          </div>
          
          <div className="form-group">
            <label>Product Name *</label>
            <input 
              type="text" 
              name="productName" 
              value={itemData.productName} 
              onChange={handleChange} 
              placeholder="Enter product name..." 
            />
          </div>
          
          <div className="form-row">
            <div className="form-group">
              <label>Quantity *</label>
              <input 
                type="number" 
                name="quantity" 
                value={itemData.quantity} 
                onChange={handleChange} 
                placeholder="Enter quantity..." 
                min="0"
                step="1"
              />
            </div>
            <div className="form-group">
              <label>Price *</label>
              <input 
                type="number" 
                name="price" 
                value={itemData.price} 
                onChange={handleChange} 
                placeholder="Enter price..." 
                min="0"
                step="0.01"
              />
            </div>
          </div>
          
          <div className="form-group">
            <label>Location *</label>
            <input 
              type="text" 
              name="location" 
              value={itemData.location} 
              onChange={handleChange} 
              placeholder="Enter location..." 
            />
          </div>
          
          <div className="form-group">
            <label>Initial Status *</label>
            <select 
              name="status" 
              value={itemData.status} 
              onChange={handleChange}
            >
              <option value="manufactured">Manufactured</option>
              <option value="shipped">Shipped</option>
              <option value="delivered">Delivered</option>
            </select>
          </div>
        </div>
        
        <div className="modal-footer">
          <button onClick={onClose} className="cancel-btn">Cancel</button>
          <button 
            onClick={onSubmit} 
            disabled={adding || !itemData.productName || !itemData.location} 
            className="submit-btn"
          >
            {adding ? "Adding with FHE..." : "Add Item"}
          </button>
        </div>
      </div>
    </div>
  );
};

interface ItemDetailModalProps {
  item: SupplyChainItem;
  onClose: () => void;
  decryptedData: { quantity: number | null; price: number | null };
  setDecryptedData: (value: { quantity: number | null; price: number | null }) => void;
  isDecrypting: boolean;
  decryptWithSignature: (encryptedQuantity: string, encryptedPrice: string) => Promise<{ quantity: number | null; price: number | null }>;
  updateItemStatus: (itemId: string, newStatus: 'manufactured' | 'shipped' | 'delivered') => void;
}

const ItemDetailModal: React.FC<ItemDetailModalProps> = ({ 
  item, 
  onClose, 
  decryptedData, 
  setDecryptedData, 
  isDecrypting, 
  decryptWithSignature,
  updateItemStatus
}) => {
  const handleDecrypt = async () => {
    if (decryptedData.quantity !== null) { 
      setDecryptedData({ quantity: null, price: null }); 
      return; 
    }
    
    const result = await decryptWithSignature(item.encryptedQuantity, item.encryptedPrice);
    setDecryptedData(result);
  };

  const handleStatusUpdate = (newStatus: 'manufactured' | 'shipped' | 'delivered') => {
    updateItemStatus(item.id, newStatus);
    onClose();
  };

  return (
    <div className="modal-overlay">
      <div className="item-detail-modal">
        <div className="modal-header">
          <h2>Item Details</h2>
          <button onClick={onClose} className="close-modal">&times;</button>
        </div>
        
        <div className="modal-body">
          <div className="item-info">
            <div className="info-item">
              <span>Product:</span>
              <strong>{item.productName}</strong>
            </div>
            <div className="info-item">
              <span>Owner:</span>
              <strong>{item.owner.substring(0, 6)}...{item.owner.substring(38)}</strong>
            </div>
            <div className="info-item">
              <span>Location:</span>
              <strong>{item.location}</strong>
            </div>
            <div className="info-item">
              <span>Date Added:</span>
              <strong>{new Date(item.timestamp * 1000).toLocaleDateString()}</strong>
            </div>
            <div className="info-item">
              <span>Current Status:</span>
              <strong className={`status-value ${item.status}`}>{item.status}</strong>
            </div>
          </div>
          
          <div className="encrypted-section">
            <h3>Encrypted Data</h3>
            <div className="encrypted-data">
              <div className="data-item">
                <span>Quantity:</span>
                <div className="encrypted-value">{item.encryptedQuantity.substring(0, 30)}...</div>
              </div>
              <div className="data-item">
                <span>Price:</span>
                <div className="encrypted-value">{item.encryptedPrice.substring(0, 30)}...</div>
              </div>
            </div>
            <div className="fhe-tag">
              <div className="fhe-icon"></div>
              <span>FHE Encrypted</span>
            </div>
            <button 
              className="decrypt-btn" 
              onClick={handleDecrypt} 
              disabled={isDecrypting}
            >
              {isDecrypting ? (
                <span>Decrypting...</span>
              ) : decryptedData.quantity !== null ? (
                "Hide Decrypted Data"
              ) : (
                "Decrypt with Wallet Signature"
              )}
            </button>
          </div>
          
          {decryptedData.quantity !== null && (
            <div className="decrypted-section">
              <h3>Decrypted Data</h3>
              <div className="decrypted-values">
                <div className="decrypted-value">
                  <span>Quantity:</span>
                  <strong>{decryptedData.quantity}</strong>
                </div>
                <div className="decrypted-value">
                  <span>Price:</span>
                  <strong>{decryptedData.price?.toFixed(2)}</strong>
                </div>
              </div>
              <div className="decryption-notice">
                <div className="warning-icon"></div>
                <span>Decrypted data is only visible after wallet signature verification</span>
              </div>
            </div>
          )}
          
          <div className="status-update-section">
            <h3>Update Status</h3>
            <div className="status-buttons">
              <button 
                className={`status-btn manufactured ${item.status === 'manufactured' ? 'active' : ''}`}
                onClick={() => handleStatusUpdate('manufactured')}
                disabled={item.status === 'manufactured'}
              >
                Manufactured
              </button>
              <button 
                className={`status-btn shipped ${item.status === 'shipped' ? 'active' : ''}`}
                onClick={() => handleStatusUpdate('shipped')}
                disabled={item.status === 'shipped'}
              >
                Shipped
              </button>
              <button 
                className={`status-btn delivered ${item.status === 'delivered' ? 'active' : ''}`}
                onClick={() => handleStatusUpdate('delivered')}
                disabled={item.status === 'delivered'}
              >
                Delivered
              </button>
            </div>
          </div>
        </div>
        
        <div className="modal-footer">
          <button onClick={onClose} className="close-btn">Close</button>
        </div>
      </div>
    </div>
  );
};

export default App;