pragma solidity ^0.8.24;

import { FHE, euint32, ebool } from "@fhevm/solidity/lib/FHE.sol";
import { SepoliaConfig } from "@fhevm/solidity/config/ZamaConfig.sol";

contract SupplyChainFHE is SepoliaConfig {
    using FHE for euint32;
    using FHE for ebool;

    address public owner;
    mapping(address => bool) public providers;
    bool public paused;
    uint256 public cooldownSeconds;
    mapping(address => uint256) public lastSubmissionTime;
    mapping(address => uint256) public lastDecryptionRequestTime;

    uint256 public currentBatchId;
    mapping(uint256 => bool) public batchClosed;

    struct DecryptionContext {
        uint256 batchId;
        bytes32 stateHash;
        bool processed;
    }
    mapping(uint256 => DecryptionContext) public decryptionContexts;

    struct EncryptedOrder {
        euint32 quantity;
        euint32 pricePerUnit;
    }
    mapping(uint256 => mapping(address => EncryptedOrder)) public batchOrders;

    struct EncryptedInventory {
        euint32 currentStock;
        euint32 reorderLevel;
    }
    mapping(address => EncryptedInventory) public providerInventories;

    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event ProviderAdded(address indexed provider);
    event ProviderRemoved(address indexed provider);
    event Paused(address account);
    event Unpaused(address account);
    event CooldownSet(uint256 oldCooldownSeconds, uint256 newCooldownSeconds);
    event BatchOpened(uint256 indexed batchId);
    event BatchClosed(uint256 indexed batchId);
    event OrderSubmitted(address indexed provider, uint256 indexed batchId);
    event InventoryUpdated(address indexed provider);
    event DecryptionRequested(uint256 indexed requestId, uint256 indexed batchId);
    event DecryptionCompleted(uint256 indexed requestId, uint256 indexed batchId, uint256 totalQuantity, uint256 totalValue);

    error NotOwner();
    error NotProvider();
    error PausedState();
    error CooldownActive();
    error BatchClosedOrInvalid();
    error InvalidBatch();
    error ReplayAttempt();
    error StateMismatch();
    error InvalidProof();
    error NotInitialized();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyProvider() {
        if (!providers[msg.sender]) revert NotProvider();
        _;
    }

    modifier whenNotPaused() {
        if (paused) revert PausedState();
        _;
    }

    modifier checkSubmissionCooldown() {
        if (block.timestamp < lastSubmissionTime[msg.sender] + cooldownSeconds) {
            revert CooldownActive();
        }
        _;
    }

    modifier checkDecryptionCooldown() {
        if (block.timestamp < lastDecryptionRequestTime[msg.sender] + cooldownSeconds) {
            revert CooldownActive();
        }
        _;
    }

    constructor() {
        owner = msg.sender;
        currentBatchId = 1;
        cooldownSeconds = 60;
    }

    function transferOwnership(address newOwner) external onlyOwner {
        address previousOwner = owner;
        owner = newOwner;
        emit OwnershipTransferred(previousOwner, newOwner);
    }

    function addProvider(address provider) external onlyOwner {
        providers[provider] = true;
        emit ProviderAdded(provider);
    }

    function removeProvider(address provider) external onlyOwner {
        providers[provider] = false;
        emit ProviderRemoved(provider);
    }

    function setPaused(bool _paused) external onlyOwner {
        if (_paused) {
            paused = true;
            emit Paused(msg.sender);
        } else {
            paused = false;
            emit Unpaused(msg.sender);
        }
    }

    function setCooldownSeconds(uint256 newCooldownSeconds) external onlyOwner {
        uint256 oldCooldownSeconds = cooldownSeconds;
        cooldownSeconds = newCooldownSeconds;
        emit CooldownSet(oldCooldownSeconds, newCooldownSeconds);
    }

    function openNewBatch() external onlyOwner whenNotPaused {
        currentBatchId++;
        batchClosed[currentBatchId] = false;
        emit BatchOpened(currentBatchId);
    }

    function closeBatch(uint256 batchId) external onlyOwner {
        if (batchId == 0 || batchId > currentBatchId || batchClosed[batchId]) revert InvalidBatch();
        batchClosed[batchId] = true;
        emit BatchClosed(batchId);
    }

    function submitOrder(
        euint32 encryptedQuantity,
        euint32 encryptedPricePerUnit
    ) external onlyProvider whenNotPaused checkSubmissionCooldown {
        if (batchClosed[currentBatchId]) revert BatchClosedOrInvalid();
        _initIfNeeded(encryptedQuantity);
        _initIfNeeded(encryptedPricePerUnit);

        batchOrders[currentBatchId][msg.sender] = EncryptedOrder(encryptedQuantity, encryptedPricePerUnit);
        lastSubmissionTime[msg.sender] = block.timestamp;
        emit OrderSubmitted(msg.sender, currentBatchId);
    }

    function updateInventory(
        euint32 encryptedCurrentStock,
        euint32 encryptedReorderLevel
    ) external onlyProvider whenNotPaused checkSubmissionCooldown {
        _initIfNeeded(encryptedCurrentStock);
        _initIfNeeded(encryptedReorderLevel);

        providerInventories[msg.sender] = EncryptedInventory(encryptedCurrentStock, encryptedReorderLevel);
        lastSubmissionTime[msg.sender] = block.timestamp;
        emit InventoryUpdated(msg.sender);
    }

    function requestBatchSummary(uint256 batchId) external whenNotPaused checkDecryptionCooldown {
        if (batchId == 0 || batchId > currentBatchId || !batchClosed[batchId]) revert InvalidBatch();

        euint32 totalEncryptedQuantity = FHE.asEuint32(0);
        euint32 totalEncryptedValue = FHE.asEuint32(0);
        address[] memory providerList = new address[](1); // Simplified: assumes one known provider for demo
        providerList[0] = msg.sender; // In a real scenario, iterate over all providers who submitted to this batch

        for (uint256 i = 0; i < providerList.length; i++) {
            EncryptedOrder memory order = batchOrders[batchId][providerList[i]];
            if (FHE.isInitialized(order.quantity)) {
                totalEncryptedQuantity = FHE.add(totalEncryptedQuantity, order.quantity);
                euint32 itemValue = FHE.mul(order.quantity, order.pricePerUnit);
                totalEncryptedValue = FHE.add(totalEncryptedValue, itemValue);
            }
        }
        _initIfNeeded(totalEncryptedQuantity);
        _initIfNeeded(totalEncryptedValue);

        bytes32[] memory cts = new bytes32[](2);
        cts[0] = FHE.toBytes32(totalEncryptedQuantity);
        cts[1] = FHE.toBytes32(totalEncryptedValue);

        bytes32 stateHash = _hashCiphertexts(cts);
        uint256 requestId = FHE.requestDecryption(cts, this.myCallback.selector);

        decryptionContexts[requestId] = DecryptionContext(batchId, stateHash, false);
        lastDecryptionRequestTime[msg.sender] = block.timestamp;
        emit DecryptionRequested(requestId, batchId);
    }

    function myCallback(
        uint256 requestId,
        bytes memory cleartexts,
        bytes memory proof
    ) public {
        if (decryptionContexts[requestId].processed) revert ReplayAttempt();
        // Security: Replay protection ensures a decryption request is processed only once.

        DecryptionContext memory ctx = decryptionContexts[requestId];
        uint256 batchId = ctx.batchId;

        euint32 totalEncryptedQuantity = FHE.asEuint32(0);
        euint32 totalEncryptedValue = FHE.asEuint32(0);
        address[] memory providerList = new address[](1); // Must match logic in requestBatchSummary
        providerList[0] = msg.sender; // Must match logic in requestBatchSummary

        for (uint256 i = 0; i < providerList.length; i++) {
            EncryptedOrder memory order = batchOrders[batchId][providerList[i]];
            if (FHE.isInitialized(order.quantity)) {
                totalEncryptedQuantity = FHE.add(totalEncryptedQuantity, order.quantity);
                euint32 itemValue = FHE.mul(order.quantity, order.pricePerUnit);
                totalEncryptedValue = FHE.add(totalEncryptedValue, itemValue);
            }
        }
        _initIfNeeded(totalEncryptedQuantity);
        _initIfNeeded(totalEncryptedValue);

        bytes32[] memory currentCts = new bytes32[](2);
        currentCts[0] = FHE.toBytes32(totalEncryptedQuantity);
        currentCts[1] = FHE.toBytes32(totalEncryptedValue);

        bytes32 currentHash = _hashCiphertexts(currentCts);
        // Security: State hash verification ensures that the contract state (ciphertexts)
        // used for decryption has not changed since the decryption was requested.
        if (currentHash != ctx.stateHash) revert StateMismatch();

        if (!FHE.checkSignatures(requestId, cleartexts, proof)) revert InvalidProof();
        // Security: Proof verification ensures the decryption proof is valid and from authorized decryptors.

        uint256 quantity;
        uint256 value;
        assembly {
            quantity := mload(add(cleartexts, 0x20))
            value := mload(add(cleartexts, 0x40))
        }

        decryptionContexts[requestId].processed = true;
        emit DecryptionCompleted(requestId, batchId, quantity, value);
    }

    function _hashCiphertexts(bytes32[] memory cts) internal pure returns (bytes32) {
        return keccak256(abi.encode(cts, address(this)));
    }

    function _initIfNeeded(euint32 v) internal pure {
        if (!FHE.isInitialized(v)) revert NotInitialized();
    }

    function _initIfNeeded(ebool b) internal pure {
        if (!FHE.isInitialized(b)) revert NotInitialized();
    }
}